'use client';

import { useEffect, useState } from 'react';
import { localDay, pretty } from '../lib/journal';
import './team-tasks.css';

type Person = { id: string; name: string; account_state: string };
type TaskData = {
  focusAreas: { id: string; title: string; objective: string; month: string }[];
  tasks: { id: string; title: string; date: string; status: string; outcome?: string }[];
};
const statusLabels: Record<string, string> = {planned: 'To do', 'in-progress': 'In progress', blocked: 'Blocked', done: 'Completed'};

export default function TeamTasks({people}: {people: Person[]}) {
  const [selected, setSelected] = useState('');
  const active = people.filter(person => person.account_state === 'active');
  const employeeId = active.some(person => person.id === selected) ? selected : active[0]?.id;
  if (!employeeId) return <section className="panel empty">Add an active direct report before assigning work.</section>;
  return <section className="panel">
    <div className="section-heading"><h2>Assign work</h2></div>
    <div className="people-content">
      <label>Assign to<select value={employeeId} onChange={event => setSelected(event.target.value)}>
        {active.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
      </select></label>
      <AssignmentForm key={employeeId} employeeId={employeeId}/>
    </div>
  </section>;
}

function AssignmentForm({employeeId}: {employeeId: string}) {
  const [data, setData] = useState<TaskData>();
  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  const [date, setDate] = useState(localDay);
  const [type, setType] = useState<'unplanned'|'planned'>('unplanned');
  const [focusId, setFocusId] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState({error: '', success: ''});
  const [version, refresh] = useState(0);
  const focusAreas = data?.focusAreas.filter(focus => focus.month === date.slice(0, 7)) || [];

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/team/tasks?employeeId=' + encodeURIComponent(employeeId), {signal: controller.signal})
      .then(async response => {
        if (!response.ok) {
          const {error} = await response.json() as {error?: string};
          throw new Error(error || 'Could not load assigned tasks.');
        }
        setData(await response.json() as TaskData);
      }).catch(error => {
        if (!controller.signal.aborted) setFeedback({error: error.message, success: ''});
      });
    return () => controller.abort();
  }, [employeeId, version]);

  async function assign(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFeedback({error: '', success: ''});
    try {
      const response = await fetch('/api/team/tasks', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({employeeId, title, instructions, date, type, focusId: type === 'planned' ? focusId : ''}),
      });
      if (!response.ok) {
        const {error} = await response.json() as {error?: string};
        throw new Error(error || 'Could not assign the task.');
      }
      setTitle('');
      setInstructions('');
      setFeedback({error: '', success: 'Task assigned. It is now in their activity log.'});
      refresh(value => value + 1);
    } catch (error) {
      setFeedback({error: (error as Error).message, success: ''});
    } finally {
      setBusy(false);
    }
  }

  return <>
    {feedback.error && <p role="alert" className="alert error">{feedback.error}</p>}
    {feedback.success && <p role="status">{feedback.success}</p>}
    <form onSubmit={assign}>
      <fieldset disabled={busy} className="assignment-fields">
        <label>Task title<input value={title} maxLength={300} required onChange={event => setTitle(event.target.value)}/></label>
        <label>Instructions <span className="optional">Optional</span><textarea rows={3} value={instructions} maxLength={10000} onChange={event => setInstructions(event.target.value)}/></label>
        <div className="form-columns">
          <label>Scheduled date<input type="date" value={date} required onChange={event => {setDate(event.target.value);setFocusId('');}}/></label>
          <label>Work type<select value={type} onChange={event => {setType(event.target.value === 'planned' ? 'planned' : 'unplanned');setFocusId('');}}>
            <option value="unplanned">Unplanned work</option><option value="planned">Linked to an objective</option>
          </select></label>
        </div>
        {type === 'planned' && <label>Objective and focus area<select value={focusId} onChange={event => setFocusId(event.target.value)} required>
          <option value="">Choose a focus area</option>
          {focusAreas.map(focus => <option key={focus.id} value={focus.id}>{focus.objective} / {focus.title}</option>)}
        </select><span className="form-hint">{!data ? 'Loading focus areas…' : !focusAreas.length ? 'There are no ready focus areas in this month.' : 'Only ready objectives for the scheduled month are shown.'}</span></label>}
        <button className="primary" disabled={busy || (type === 'planned' && !focusId)}>{busy ? 'Assigning…' : 'Assign task'}</button>
      </fieldset>
    </form>
    <h3>Tasks you assigned</h3>
    {!data ? <p className="muted">Loading assigned tasks…</p> : !data.tasks.length ? <p className="muted">No tasks assigned to this person yet.</p> :
      data.tasks.map(task => <div className="request-card" key={task.id}>
        <b>{task.title}</b> <span className={'badge ' + task.status}>{statusLabels[task.status]}</span>
        <p>{pretty(task.date)}</p>
        {task.outcome && <p>{task.outcome}</p>}
      </div>)}
  </>;
}
