'use client';

import { useId, useState, type DragEvent } from 'react';
import { Bug, CheckSquare, GripVertical, MessageSquare, Sparkles } from 'lucide-react';
import type { Task, TaskStatus, TaskType } from '@/features/tasks/task-api';
import { formatTaskDate, taskPriorityLabel, taskStatusLabel } from '@/features/tasks/task-format';
import { BOARD_COLUMNS, NEXT_STATUS } from './projects-api';

export const typeLabel: Record<TaskType, string> = { TASK: 'Task', BUG: 'Bug', IMPROVEMENT: 'Improvement' };
const typeIcon = { TASK: CheckSquare, BUG: Bug, IMPROVEMENT: Sparkles } as const;
const typeTone: Record<TaskType, string> = { TASK: 'text-primary', BUG: 'text-danger', IMPROVEMENT: 'text-success' };
// One edge color per workflow stage; the board's visual spine.
const edge: Record<TaskStatus, string> = { TODO: 'bg-text-disabled', IN_PROGRESS: 'bg-primary', REVIEW: 'bg-brand-accent', BLOCKED: 'bg-danger', DONE: 'bg-success', CANCELLED: 'bg-border-strong' };
const text: Record<TaskStatus, string> = { TODO: 'text-text-secondary', IN_PROGRESS: 'text-primary', REVIEW: 'text-brand-accent', BLOCKED: 'text-danger', DONE: 'text-success', CANCELLED: 'text-text-muted' };

export function TypeIcon({ type, className = 'size-4' }: { type: TaskType; className?: string }) {
  const Icon = typeIcon[type];
  return <Icon aria-label={typeLabel[type]} role="img" className={`${className} ${typeTone[type]}`} />;
}
export function StatusPill({ status }: { status: TaskStatus }) {
  return <span className={`inline-flex items-center gap-1.5 rounded-md border border-border-subtle px-2 py-0.5 text-xs ${text[status]}`}><span aria-hidden className={`size-1.5 rounded-full ${edge[status]}`} />{taskStatusLabel[status]}</span>;
}
export const priorityTone = (p: Task['priority']) => (p === 'CRITICAL' ? 'text-danger font-medium' : p === 'HIGH' ? 'text-warning' : 'text-text-muted');
export function Avatar({ name }: { name: string | undefined }) {
  return <span title={name ?? 'Unassigned'} className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-muted text-[10px] font-medium text-primary">{(name ?? '?').slice(0, 1).toUpperCase()}</span>;
}

/** Accessible alternative to dragging: a labelled select listing only the transitions the server allows. */
export function MoveSelect({ task, onMove, disabled }: { task: Task; onMove: (status: TaskStatus) => void; disabled?: boolean }) {
  const options = NEXT_STATUS[task.status];
  const id = useId();
  if (!options.length || disabled) return null;
  return (
    <>
      <label htmlFor={id} className="sr-only">Move {task.ticketKey} to another status</label>
      <select id={id} value="" onChange={(e) => e.target.value && onMove(e.target.value as TaskStatus)} className="h-7 w-full rounded-md border border-border-default bg-bg-card px-1.5 text-xs text-text-secondary outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30">
        <option value="">Move to…</option>
        {options.map((status) => <option key={status} value={status}>{taskStatusLabel[status]}</option>)}
      </select>
    </>
  );
}

export function TicketCard({ task, onOpen, onMove, dragging, onDragStart, onDragEnd }: { task: Task; onOpen: (id: string) => void; onMove: (task: Task, status: TaskStatus) => void; dragging: boolean; onDragStart: (e: DragEvent, task: Task) => void; onDragEnd: () => void }) {
  const canMove = Boolean(task.permissions?.canEdit);
  return (
    <li>
      <article draggable={canMove} onDragStart={(e) => onDragStart(e, task)} onDragEnd={onDragEnd} className={`group rounded-xl border border-border-subtle bg-bg-card p-3 transition-[border-color,opacity] hover:border-border-strong ${dragging ? 'opacity-40' : ''}`}>
        <div className="flex items-start gap-2">
          <TypeIcon type={task.type} className="mt-0.5 size-4 shrink-0" />
          <button type="button" onClick={() => onOpen(task.id)} className="min-w-0 flex-1 rounded text-left text-sm leading-snug text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
            <span className="line-clamp-3">{task.title}</span>
          </button>
          {canMove ? <GripVertical aria-hidden className="mt-0.5 size-4 shrink-0 cursor-grab text-text-disabled opacity-0 transition-opacity group-hover:opacity-100" /> : null}
        </div>
        {task.labels.length ? <div className="mt-2 flex flex-wrap gap-1">{task.labels.slice(0, 3).map((label) => <span key={label} className="rounded bg-bg-hover px-1.5 py-0.5 text-[11px] text-text-secondary">{label}</span>)}</div> : null}
        {task.status === 'BLOCKED' ? <p className="mt-2 rounded-md bg-danger-muted/30 px-2 py-1 text-xs text-danger">Blocked{task.blockedReason ? `: ${task.blockedReason}` : ''}</p> : null}
        <div className="mt-3 flex items-center gap-2 text-xs text-text-muted">
          <span className="font-mono">{task.ticketKey}</span>
          <span className={priorityTone(task.priority)}>{taskPriorityLabel[task.priority]}</span>
          {task.isOverdue ? <span className="text-danger">{task.daysOverdue}d overdue</span> : task.dueDate ? <span>{formatTaskDate(task.dueDate)}</span> : null}
          {task.sourceMessageId ? <MessageSquare aria-label="Created from a chat message" role="img" className="size-3.5" /> : null}
          <span className="ml-auto"><Avatar name={task.assignee?.name} /></span>
        </div>
        {canMove ? <div className="mt-2"><MoveSelect task={task} onMove={(status) => onMove(task, status)} /></div> : null}
      </article>
    </li>
  );
}

export function Board({ tickets, onOpen, onMove }: { tickets: Task[]; onOpen: (id: string) => void; onMove: (task: Task, status: TaskStatus) => void }) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<TaskStatus | null>(null);
  const dragged = tickets.find((task) => task.id === dragId);
  // Blocked tickets stay in the "In progress" column so work never disappears from the board.
  const columnOf = (task: Task): TaskStatus => (task.status === 'BLOCKED' ? 'IN_PROGRESS' : task.status);
  const allowed = (target: TaskStatus) => Boolean(dragged) && (target === columnOf(dragged!) ? false : NEXT_STATUS[dragged!.status].includes(target));
  return (
    <div className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-3 lg:grid lg:grid-cols-5 lg:overflow-visible" role="group" aria-label="Ticket board">
      {BOARD_COLUMNS.map((status) => {
        const items = tickets.filter((task) => columnOf(task) === status);
        const droppable = dragged ? allowed(status) : false;
        return (
          <section key={status} aria-label={`${taskStatusLabel[status]}, ${items.length} tickets`} onDragOver={(e) => { if (droppable) { e.preventDefault(); setOver(status); } }} onDragLeave={() => setOver((cur) => (cur === status ? null : cur))} onDrop={(e) => { e.preventDefault(); setOver(null); if (dragged && droppable) onMove(dragged, status); setDragId(null); }}
            className={`flex min-h-48 w-[17.5rem] shrink-0 snap-start flex-col overflow-hidden rounded-2xl border bg-bg-base/60 transition-colors lg:w-auto ${over === status ? 'border-primary bg-primary-muted/20' : dragged && !droppable && columnOf(dragged) !== status ? 'border-border-subtle opacity-60' : 'border-border-subtle'}`}>
            <div aria-hidden className={`h-0.5 ${edge[status]}`} />
            <h3 className="flex items-center justify-between px-3 py-2.5 text-xs font-medium text-text-secondary">{taskStatusLabel[status]}<span className="rounded-full bg-bg-hover px-2 py-0.5 text-[11px] text-text-muted">{items.length}</span></h3>
            <ul className="flex flex-1 flex-col gap-2 px-2 pb-2">
              {items.map((task) => <TicketCard key={task.id} task={task} onOpen={onOpen} onMove={onMove} dragging={dragId === task.id} onDragStart={(e, t) => { setDragId(t.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.id); }} onDragEnd={() => { setDragId(null); setOver(null); }} />)}
              {!items.length ? <li className="rounded-lg border border-dashed border-border-subtle px-3 py-6 text-center text-xs text-text-disabled">{dragged && droppable ? 'Drop here' : 'No tickets'}</li> : null}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function TicketList({ tickets, onOpen }: { tickets: Task[]; onOpen: (id: string) => void }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-border-subtle bg-bg-card/45">
      <table className="w-full min-w-[720px] text-left text-sm">
        <caption className="sr-only">Project tickets</caption>
        <thead className="border-b border-border-subtle text-xs text-text-muted"><tr><th scope="col" className="px-4 py-3 font-medium">Ticket</th><th scope="col" className="px-3 py-3 font-medium">Status</th><th scope="col" className="px-3 py-3 font-medium">Priority</th><th scope="col" className="px-3 py-3 font-medium">Assignee</th><th scope="col" className="px-3 py-3 font-medium">Due</th></tr></thead>
        <tbody>
          {tickets.map((task) => (
            <tr key={task.id} className="border-b border-border-subtle/60 last:border-0 hover:bg-bg-hover/40">
              <td className="px-4 py-3"><button type="button" onClick={() => onOpen(task.id)} className="flex items-center gap-2 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-primary/60"><TypeIcon type={task.type} /><span className="font-mono text-xs text-text-muted">{task.ticketKey}</span><span className="text-text-primary">{task.title}</span></button>{task.labels.length ? <span className="ml-6 mt-1 flex gap-1">{task.labels.map((l) => <span key={l} className="rounded bg-bg-hover px-1.5 text-[11px] text-text-secondary">{l}</span>)}</span> : null}</td>
              <td className="px-3 py-3"><StatusPill status={task.status} /></td>
              <td className={`px-3 py-3 ${priorityTone(task.priority)}`}>{taskPriorityLabel[task.priority]}</td>
              <td className="px-3 py-3"><span className="flex items-center gap-2 text-text-secondary"><Avatar name={task.assignee?.name} />{task.assignee?.name ?? 'Unassigned'}</span></td>
              <td className={`px-3 py-3 ${task.isOverdue ? 'text-danger' : 'text-text-secondary'}`}>{formatTaskDate(task.dueDate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
