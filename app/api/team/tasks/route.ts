import { z } from 'zod';
import { body, database, fail, json, ownRecords, staffAccess } from '../../../../lib/server';
import { canWork } from '../../../../lib/workflow';

const input = z.object({
  employeeId: z.string().min(1).max(200),
  title: z.string().trim().min(1).max(300),
  instructions: z.string().trim().max(10000).default(''),
  date: z.iso.date(),
  type: z.enum(['planned', 'unplanned']),
  focusId: z.string().max(200).default(''),
});

async function assignmentAccess(employeeId: string) {
  const manager = await staffAccess();
  if (manager instanceof Response) return manager;
  if (manager.role !== 'manager') return fail('Only line managers can assign tasks.', 403);
  const employee = await database().prepare(`
    SELECT p.id FROM journal_people p JOIN journal_access a ON a.user_id=p.id
    WHERE p.id=? AND p.manager_id=? AND a.state='active' AND a.role!='admin'
  `).bind(employeeId, manager.id).first();
  return employee ? manager : fail('Choose an active direct report.', 404);
}

export async function GET(req: Request) {
  const employeeId = new URL(req.url).searchParams.get('employeeId') || '';
  const manager = await assignmentAccess(employeeId);
  if (manager instanceof Response) return manager;
  const records = await ownRecords(employeeId);
  const focusAreas = records.filter(row => row.kind === 'focus').flatMap(focus => {
    const objective = records.find(row => row.kind === 'objective' && row.id === focus.data.objectiveId);
    return objective && canWork(objective) ? [{
      id: focus.id, title: focus.data.title, objective: objective.data.title, month: objective.data.month,
    }] : [];
  });
  const tasks = records.filter(row => row.kind === 'activity' && row.data.assignment?.managerId === manager.id)
    .map(({id, data}) => ({id, title: data.title, date: data.date, status: data.status, type: data.type, outcome: data.outcome}))
    .sort((a, b) => b.date.localeCompare(a.date));
  return json({focusAreas, tasks});
}

export async function POST(req: Request) {
  let payload;
  try { payload = input.safeParse(await body(req)); }
  catch { return fail('Invalid request or origin.'); }
  if (!payload.success) return fail('Enter a task title, valid date and work type.');
  const task = payload.data;
  const manager = await assignmentAccess(task.employeeId);
  if (manager instanceof Response) return manager;
  if ((task.type === 'planned') !== Boolean(task.focusId)) {
    return fail('Linked work needs a focus area. Unplanned work has no focus area.');
  }

  let focusGuard = '';
  const focusArgs: string[] = [];
  if (task.focusId) {
    const records = await ownRecords(task.employeeId);
    const focus = records.find(row => row.kind === 'focus' && row.id === task.focusId);
    const objective = focus && records.find(row => row.kind === 'objective' && row.id === focus.data.objectiveId);
    if (!focus || !objective || !canWork(objective) || objective.data.month !== task.date.slice(0, 7)) {
      return fail('Choose a focus area from a ready objective in the task’s month.');
    }
    focusGuard = `AND EXISTS (SELECT 1 FROM journal_records WHERE id=? AND owner=? AND revision=?)
                  AND EXISTS (SELECT 1 FROM journal_records WHERE id=? AND owner=? AND revision=?)`;
    focusArgs.push(focus.id, task.employeeId, focus.revision, objective.id, task.employeeId, objective.revision);
  }

  const data = {
    title: task.title, date: task.date, type: task.type, focusId: task.focusId,
    status: 'planned', contribution: 0, minutes: 0, outcome: '',
    assignment: {managerId: manager.id, managerName: manager.name, instructions: task.instructions},
  };
  const result = await database().prepare(`
    INSERT INTO journal_records (id,owner,kind,data,revision)
    SELECT ?,?,'activity',?,?
    WHERE EXISTS (
      SELECT 1 FROM journal_people p JOIN journal_access a ON a.user_id=p.id
      WHERE p.id=? AND p.manager_id=? AND a.state='active' AND a.role!='admin'
    ) AND EXISTS (SELECT 1 FROM journal_access WHERE user_id=? AND role='manager' AND state='active')
    ${focusGuard}
  `).bind(crypto.randomUUID(), task.employeeId, JSON.stringify(data), crypto.randomUUID(),
    task.employeeId, manager.id, manager.id, ...focusArgs).run();
  if (!result.meta.changes) return fail('The reporting line or focus area changed. Refresh before assigning.', 409);
  return json({ok: true});
}
