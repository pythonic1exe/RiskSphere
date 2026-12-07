'use client';
/* global navigator */

import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, EyeOff, Link2, MessageSquare, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MorphNativeSelect } from '@/components/ui/morph-select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { apiRequest } from '@/features/auth/auth-client';
import type { TaskPriority, TaskStatus, TaskType } from '@/features/tasks/task-api';
import { formatTaskDate, formatTaskRelativeDate, taskPriorityLabel, taskStatusLabel } from '@/features/tasks/task-format';
import { NEXT_STATUS, projectsApi, projectTicketLink, STATUS_NEEDS_REASON, type TicketLink, type TicketSource } from './projects-api';
import { StatusPill, TypeIcon, typeLabel } from './ticket-ui';

type Member = { id: string; name: string };
const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong');
const activityText = (a: { type: string; fromStatus: string | null; toStatus: string | null; metadata: Record<string, unknown> | null }) => {
  const label = (s: string | null) => (s ? taskStatusLabel[s as TaskStatus] ?? s : '');
  if (a.toStatus && a.fromStatus) return `moved this from ${label(a.fromStatus)} to ${label(a.toStatus)}`;
  const map: Record<string, string> = { CREATED: 'created this ticket', UPDATED: 'updated details', ASSIGNED: 'assigned this ticket', UNASSIGNED: 'unassigned this ticket', REASSIGNED: 'reassigned this ticket', PRIORITY_CHANGED: `changed priority to ${String(a.metadata?.newPriority ?? '').toLowerCase()}`, DUE_DATE_CHANGED: 'changed the due date', MOVED: 'moved this into a project', LABELS_CHANGED: 'changed labels', TYPE_CHANGED: `changed type to ${String(a.metadata?.newType ?? '').toLowerCase()}`, LINKED: `linked ${String(a.metadata?.label ?? 'a record')}`, UNLINKED: 'removed a link' };
  return map[a.type] ?? a.type.toLowerCase().replaceAll('_', ' ');
};

export function TicketSheet({ organizationId, taskId, members, readOnly, onClose, onOpenSource }: { organizationId: string; taskId: string | null; members: Member[]; readOnly: boolean; onClose: () => void; onOpenSource: (channelId: string, messageId: string | null, parentId: string | null) => void }) {
  const qc = useQueryClient();
  const open = Boolean(taskId);
  const id = taskId ?? '';
  const enabled = Boolean(taskId);
  const ticket = useQuery({ queryKey: ['ticket', organizationId, id], queryFn: () => projectsApi.ticket(organizationId, id), enabled });
  const comments = useQuery({ queryKey: ['ticket-comments', organizationId, id], queryFn: () => projectsApi.comments(organizationId, id), enabled });
  const activity = useQuery({ queryKey: ['ticket-activity', organizationId, id], queryFn: () => projectsApi.activity(organizationId, id), enabled });
  const links = useQuery({ queryKey: ['ticket-links', organizationId, id], queryFn: () => projectsApi.links(organizationId, id), enabled });
  const watchers = useQuery({ queryKey: ['ticket-watchers', organizationId, id], queryFn: () => projectsApi.watchers(organizationId, id), enabled });
  const source = useQuery({ queryKey: ['ticket-source', organizationId, id], queryFn: () => projectsApi.source(organizationId, id), enabled });
  const task = ticket.data;
  const [error, setError] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [labels, setLabels] = useState('');
  const [comment, setComment] = useState('');
  const [pending, setPending] = useState<TaskStatus | null>(null);
  const [reason, setReason] = useState('');
  useEffect(() => { if (task) { setDescription(task.description ?? ''); setLabels(task.labels.join(', ')); setError(null); setPending(null); } }, [task?.id, task?.updatedAt]);
  const refresh = () => { for (const key of ['ticket', 'ticket-activity', 'ticket-links', 'ticket-watchers', 'ticket-comments']) void qc.invalidateQueries({ queryKey: [key, organizationId, id] }); void qc.invalidateQueries({ queryKey: ['project-tickets', organizationId] }); };
  const edit = useMutation({ mutationFn: (body: Parameters<typeof projectsApi.updateTicket>[2]) => projectsApi.updateTicket(organizationId, id, { ...body, ...(task ? { expectedUpdatedAt: task.updatedAt } : {}) }), onSuccess: () => { setError(null); refresh(); }, onError: (e) => { setError(errorText(e)); refresh(); } });
  const move = useMutation({ mutationFn: (v: { status: TaskStatus; reason?: string }) => projectsApi.transition(organizationId, id, { ...v, ...(task ? { expectedStatus: task.status } : {}) }), onSuccess: () => { setPending(null); setReason(''); setError(null); refresh(); }, onError: (e) => { setError(errorText(e)); refresh(); } });
  const addComment = useMutation({ mutationFn: () => projectsApi.addComment(organizationId, id, comment), onSuccess: () => { setComment(''); setError(null); refresh(); }, onError: (e) => setError(errorText(e)) });
  const delComment = useMutation({ mutationFn: (cid: string) => projectsApi.deleteComment(organizationId, id, cid), onSuccess: refresh, onError: (e) => setError(errorText(e)) });
  const watch = useMutation({ mutationFn: (on: boolean) => projectsApi.setWatching(organizationId, id, on), onSuccess: refresh });
  const delLink = useMutation({ mutationFn: (lid: string) => projectsApi.removeLink(organizationId, id, lid), onSuccess: refresh, onError: (e) => setError(errorText(e)) });
  const canEdit = Boolean(task?.permissions?.canEdit) && !readOnly;
  const canComment = !readOnly && Boolean(task);

  function choose(status: TaskStatus) {
    if (STATUS_NEEDS_REASON.includes(status)) { setPending(status); return; }
    move.mutate({ status });
  }
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto border-border-default bg-bg-elevated sm:max-w-[640px]">
        <SheetHeader className="border-b border-border-subtle pr-12">
          <SheetDescription className="flex items-center gap-2 font-mono text-xs">{task ? <><TypeIcon type={task.type} />{task.ticketKey ?? task.taskNumber}{task.project ? <span className="font-sans text-text-muted">· {task.project.name}</span> : null}</> : 'Loading ticket'}</SheetDescription>
          <SheetTitle className="text-lg leading-snug">{task?.title ?? '…'}</SheetTitle>
        </SheetHeader>
        {ticket.isError ? <p role="alert" className="m-5 rounded-xl border border-danger/30 bg-danger-muted/20 p-4 text-sm text-danger">This ticket is unavailable. It may have been moved, or you may not have access.</p> : null}
        {task ? (
          <div className="space-y-6 p-5">
            {error ? <p role="alert" className="flex items-start justify-between gap-3 rounded-lg border border-danger/30 bg-danger-muted/20 px-3 py-2 text-sm text-danger">{error}<button type="button" aria-label="Dismiss" onClick={() => setError(null)}><X className="size-4" /></button></p> : null}

            <div className="flex flex-wrap items-center gap-3">
              <StatusPill status={task.status} />
              {canEdit && NEXT_STATUS[task.status].length ? <MorphNativeSelect aria-label="Change status" value="" onChange={(v) => choose(v as TaskStatus)}><option value="">Change status…</option>{NEXT_STATUS[task.status].map((s) => <option key={s} value={s}>{taskStatusLabel[s]}</option>)}</MorphNativeSelect> : null}
              <button type="button" onClick={() => watch.mutate(!watchers.data?.watching)} className="ml-auto inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-text-secondary outline-none hover:bg-bg-hover focus-visible:ring-2 focus-visible:ring-primary/60">
                {watchers.data?.watching ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}{watchers.data?.watching ? 'Stop watching' : 'Watch'}<span className="text-text-muted">({watchers.data?.data.length ?? 0})</span>
              </button>
            </div>

            {pending ? (
              <form className="space-y-2 rounded-xl border border-border-default bg-bg-card p-3" onSubmit={(e) => { e.preventDefault(); if (reason.trim()) move.mutate({ status: pending, reason }); }}>
                <label className="text-sm text-text-primary" htmlFor="reason">{pending === 'BLOCKED' ? 'What is blocking this ticket?' : pending === 'CANCELLED' ? 'Why is this ticket being cancelled?' : 'Why is this ticket being reopened?'}</label>
                <Input id="reason" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
                <div className="flex gap-2"><Button type="submit" size="sm" disabled={!reason.trim() || move.isPending}>{pending === 'BLOCKED' ? 'Mark blocked' : pending === 'CANCELLED' ? 'Cancel ticket' : 'Reopen'}</Button><Button type="button" size="sm" variant="ghost" onClick={() => setPending(null)}>Keep as is</Button></div>
              </form>
            ) : null}
            {task.status === 'BLOCKED' && task.blockedReason ? <p className="rounded-lg bg-danger-muted/25 px-3 py-2 text-sm text-danger">Blocked: {task.blockedReason}</p> : null}

            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Assignee">{canEdit ? <MorphNativeSelect aria-label="Assignee" className="w-full" value={task.assigneeMembershipId ?? 'NONE'} onChange={(v) => edit.mutate({ assigneeMembershipId: v === 'NONE' ? null : v })}><option value="NONE">Unassigned</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</MorphNativeSelect> : <span className="text-sm text-text-secondary">{task.assignee?.name ?? 'Unassigned'}</span>}</Field>
              <Field label="Priority">{canEdit ? <MorphNativeSelect aria-label="Priority" className="w-full" value={task.priority} onChange={(v) => edit.mutate({ priority: v as TaskPriority })}>{(Object.keys(taskPriorityLabel) as TaskPriority[]).map((p) => <option key={p} value={p}>{taskPriorityLabel[p]}</option>)}</MorphNativeSelect> : <span className="text-sm text-text-secondary">{taskPriorityLabel[task.priority]}</span>}</Field>
              <Field label="Type">{canEdit && task.projectId ? <MorphNativeSelect aria-label="Type" className="w-full" value={task.type} onChange={(v) => edit.mutate({ type: v as TaskType })}>{(Object.keys(typeLabel) as TaskType[]).map((t) => <option key={t} value={t}>{typeLabel[t]}</option>)}</MorphNativeSelect> : <span className="text-sm text-text-secondary">{typeLabel[task.type]}</span>}</Field>
              <Field label="Due date">{canEdit ? <Input type="date" aria-label="Due date" defaultValue={task.dueDate?.slice(0, 10) ?? ''} key={task.dueDate ?? 'none'} onBlur={(e) => { if (e.target.value !== (task.dueDate?.slice(0, 10) ?? '')) edit.mutate({ dueDate: e.target.value ? new Date(e.target.value).toISOString() : null }); }} /> : <span className="text-sm text-text-secondary">{formatTaskDate(task.dueDate)}</span>}</Field>
              {task.projectId ? <Field label="Labels" wide>{canEdit ? <Input aria-label="Labels, comma separated" value={labels} placeholder="e.g. access-review, q3" onChange={(e) => setLabels(e.target.value)} onBlur={() => { const next = labels.split(',').map((l) => l.trim()).filter(Boolean); if (next.join() !== task.labels.join()) edit.mutate({ labels: next }); }} /> : <span className="text-sm text-text-secondary">{task.labels.join(', ') || 'None'}</span>}</Field> : null}
            </dl>

            <section aria-labelledby="desc"><h3 id="desc" className="mb-2 text-sm font-medium text-text-primary">Description</h3>
              {canEdit ? <><Textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Add context, steps to reproduce, or acceptance criteria" />{description !== (task.description ?? '') ? <div className="mt-2 flex gap-2"><Button size="sm" disabled={edit.isPending} onClick={() => edit.mutate({ description })}>Save description</Button><Button size="sm" variant="ghost" onClick={() => setDescription(task.description ?? '')}>Discard</Button></div> : null}</> : <p className="whitespace-pre-wrap text-sm text-text-secondary">{task.description || 'No description.'}</p>}
            </section>

            <SourceBlock source={source.data} onOpen={onOpenSource} />

            <section aria-labelledby="links"><h3 id="links" className="mb-2 text-sm font-medium text-text-primary">Linked records</h3>
              <ul className="space-y-1.5">{links.data?.data.map((l) => <li key={l.id} className="flex items-center gap-2 rounded-lg border border-border-subtle px-3 py-1.5 text-sm"><span className="rounded bg-bg-hover px-1.5 text-[11px] text-text-muted">{l.type.toLowerCase()}</span><span className="min-w-0 flex-1 truncate text-text-secondary">{l.label}</span>{canEdit ? <button type="button" aria-label={`Remove link ${l.label}`} onClick={() => delLink.mutate(l.id)} className="text-text-muted hover:text-danger"><Trash2 className="size-3.5" /></button> : null}</li>)}</ul>
              {!links.data?.data.length ? <p className="text-sm text-text-muted">Nothing linked yet.</p> : null}
              {canEdit ? <LinkPicker organizationId={organizationId} taskId={id} existing={links.data?.data ?? []} onDone={refresh} onError={setError} /> : null}
            </section>

            <section aria-labelledby="disc"><h3 id="disc" className="mb-2 flex items-center gap-2 text-sm font-medium text-text-primary"><MessageSquare className="size-4" />Discussion</h3>
              <ul className="space-y-3">{comments.data?.data.map((c) => <li key={c.id} className="rounded-xl bg-bg-card p-3"><div className="flex items-center gap-2 text-xs text-text-muted"><span className="font-medium text-text-secondary">{c.author.name}</span><time dateTime={c.createdAt}>{formatTaskRelativeDate(c.createdAt)}</time>{c.editedAt ? <span>(edited)</span> : null}{c.mine || task.permissions?.canManage ? <button type="button" aria-label="Delete comment" onClick={() => delComment.mutate(c.id)} className="ml-auto hover:text-danger"><Trash2 className="size-3.5" /></button> : null}</div><p className="mt-1 whitespace-pre-wrap text-sm text-text-primary">{c.body}</p></li>)}</ul>
              {!comments.data?.data.length ? <p className="text-sm text-text-muted">No comments yet.</p> : null}
              {canComment ? <form className="mt-3 space-y-2" onSubmit={(e) => { e.preventDefault(); if (comment.trim()) addComment.mutate(); }}><label htmlFor="new-comment" className="sr-only">Add a comment</label><Textarea id="new-comment" rows={3} value={comment} maxLength={4000} onChange={(e) => setComment(e.target.value)} placeholder="Write a comment" /><Button type="submit" size="sm" disabled={!comment.trim() || addComment.isPending}>Comment</Button></form> : <p className="mt-3 text-xs text-text-muted">You have read-only access, so you can't comment.</p>}
            </section>

            <section aria-labelledby="hist"><h3 id="hist" className="mb-2 text-sm font-medium text-text-primary">Activity</h3>
              <ol className="space-y-2 border-l border-border-subtle pl-4">{activity.data?.data.slice().reverse().map((a) => <li key={a.id} className="text-xs text-text-secondary"><span className="text-text-primary">{a.actorMembership.user.displayName || a.actorMembership.user.email}</span> {activityText(a)} <time dateTime={a.createdAt} className="text-text-muted">· {formatTaskRelativeDate(a.createdAt)}</time></li>)}</ol>
            </section>

            <button type="button" onClick={() => void navigator.clipboard?.writeText(projectTicketLink(task.id))} className="inline-flex items-center gap-1.5 text-xs text-text-muted hover:text-text-primary"><Link2 className="size-3.5" />Copy ticket link (shows a preview in chat)</button>
          </div>
        ) : ticket.isLoading ? <p className="p-5 text-sm text-text-muted">Loading ticket…</p> : null}
      </SheetContent>
    </Sheet>
  );
}

function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return <div className={wide ? 'sm:col-span-2' : ''}><dt className="mb-1 text-xs text-text-muted">{label}</dt><dd>{children}</dd></div>;
}

function SourceBlock({ source, onOpen }: { source: TicketSource | undefined; onOpen: (channelId: string, messageId: string | null, parentId: string | null) => void }) {
  if (!source?.exists) return null;
  return (
    <section aria-labelledby="src" className="rounded-xl border border-border-subtle bg-bg-card/60 p-3">
      <h3 id="src" className="mb-1 flex items-center gap-2 text-sm font-medium text-text-primary"><MessageSquare className="size-4" />Created from a conversation</h3>
      {!source.accessible ? <p className="text-sm text-text-muted">This ticket was created from a conversation you can't access.</p> : (
        <p className="text-sm text-text-secondary">{source.channelName ? <>In <span className="text-text-primary">{source.channelName}</span>{source.archived ? ' (archived)' : ''}. </> : null}{source.messageDeleted ? 'The original message was deleted.' : <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => onOpen(source.channelId, source.messageId, source.parentId)}>Go to the message</button>}{source.messageDeleted ? <> <button type="button" className="text-primary hover:underline" onClick={() => onOpen(source.channelId, null, null)}>Open conversation</button></> : null}</p>
      )}
    </section>
  );
}

const pickers: Array<{ type: TicketLink['type']; label: string; path: string }> = [
  { type: 'RISK', label: 'Risk', path: 'risks' }, { type: 'CONTROL', label: 'Control', path: 'controls' }, { type: 'AUDIT', label: 'Audit', path: 'audits' }, { type: 'FINDING', label: 'Finding', path: 'findings' }, { type: 'EVIDENCE', label: 'Evidence', path: 'evidence' },
];
function LinkPicker({ organizationId, taskId, existing, onDone, onError }: { organizationId: string; taskId: string; existing: TicketLink[]; onDone: () => void; onError: (m: string) => void }) {
  const [type, setType] = useState<TicketLink['type']>('RISK');
  const [search, setSearch] = useState('');
  const path = pickers.find((p) => p.type === type)!.path;
  const results = useQuery({ queryKey: ['link-picker', organizationId, path, search], queryFn: () => apiRequest<{ data: Array<Record<string, unknown>> }>(`/organizations/${organizationId}/${path}?pageSize=8${search ? `&search=${encodeURIComponent(search)}` : ''}`), staleTime: 15_000 });
  const add = useMutation({ mutationFn: (entityId: string) => projectsApi.addLink(organizationId, taskId, type, entityId), onSuccess: onDone, onError: (e) => onError(errorText(e)) });
  const label = (row: Record<string, unknown>) => [row.code ?? row.findingNumber, row.title].filter(Boolean).join(' · ') || String(row.id);
  return (
    <details className="mt-2 rounded-lg border border-border-subtle p-2 text-sm"><summary className="cursor-pointer text-text-secondary outline-none focus-visible:ring-2 focus-visible:ring-primary/60">Link a risk, control, audit, finding or evidence</summary>
      <div className="mt-2 flex gap-2"><MorphNativeSelect aria-label="Record type" value={type} onChange={(v) => setType(v as TicketLink['type'])}>{pickers.map((p) => <option key={p.type} value={p.type}>{p.label}</option>)}</MorphNativeSelect><Input aria-label="Search records" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto">{results.data?.data.filter((row) => !existing.some((l) => l.entityId === row.id)).map((row) => <li key={String(row.id)}><button type="button" onClick={() => add.mutate(String(row.id))} className="w-full truncate rounded px-2 py-1 text-left text-text-secondary outline-none hover:bg-bg-hover focus-visible:ring-2 focus-visible:ring-primary/60">{label(row)}</button></li>)}</ul>
      {results.isError ? <p className="text-xs text-danger">Couldn't load records.</p> : null}
    </details>
  );
}
