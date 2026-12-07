'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { MorphNativeSelect } from '@/components/ui/morph-select';
import { Textarea } from '@/components/ui/textarea';
import { projectsApi } from '@/features/projects/projects-api';
import { typeLabel } from '@/features/projects/ticket-ui';
import type { TaskPriority, TaskType } from '@/features/tasks/task-api';
import { taskPriorityLabel } from '@/features/tasks/task-format';
import { chatApi, type Message } from './chat-api';

/** The server never copies message text. The excerpt below is shown to the author and only shared if they choose to include it. */
export function TicketFromMessageDialog({ orgId, message, channelLabel, members, onClose, onCreated }: { orgId: string; message: Message | null; channelLabel: string; members: Array<{ id: string; name: string }>; onClose: () => void; onCreated: (ticketId: string, key: string | null) => void }) {
  const projects = useQuery({ queryKey: ['projects', orgId], queryFn: () => projectsApi.list(orgId), enabled: Boolean(message) });
  const writable = (projects.data?.data ?? []).filter((p) => p.accessible && p.permissions.canWrite && !p.archivedAt);
  const [projectId, setProjectId] = useState(''); const [type, setType] = useState<TaskType>('TASK'); const [priority, setPriority] = useState<TaskPriority>('MEDIUM'); const [title, setTitle] = useState(''); const [assignee, setAssignee] = useState('NONE');
  const [include, setInclude] = useState(false); const [excerpt, setExcerpt] = useState(''); const [ack, setAck] = useState(false);
  useEffect(() => { if (message) { setTitle(message.body.replace(/\s+/g, ' ').slice(0, 80)); setExcerpt(message.body.slice(0, 600)); setInclude(false); setAck(false); setProjectId(''); } }, [message?.id]);
  const project = writable.find((p) => p.id === projectId);
  const audience = useQuery({ queryKey: ['ticket-audience', orgId, message?.id, projectId], queryFn: () => chatApi.audience(orgId, message!.id, projectId), enabled: Boolean(message && projectId) });
  const eligible = project?.visibility === 'PRIVATE' ? members.filter((m) => project.members?.some((pm) => pm.membershipId === m.id)) : members;
  const need = audience.data?.requiresAcknowledgement ?? false;
  const create = useMutation({ mutationFn: () => chatApi.createTicket(orgId, message!.id, { projectId, type, title, priority, ...(include && excerpt.trim() ? { description: excerpt.trim() } : {}), assigneeMembershipId: assignee === 'NONE' ? null : assignee, acknowledgeAudience: ack }), onSuccess: (t) => onCreated(t.id, t.ticketKey) });
  return (
    <Dialog open={Boolean(message)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg"><DialogHeader><DialogTitle>Create ticket from message</DialogTitle><DialogDescription>The ticket will link back to this message. Nothing from the conversation is copied unless you include it below.</DialogDescription></DialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
          <div className="space-y-1.5"><label className="text-sm text-text-secondary">Project</label><MorphNativeSelect aria-label="Project" className="w-full" value={projectId || 'NONE'} onChange={(v) => { setProjectId(v === 'NONE' ? '' : v); setAck(false); setAssignee('NONE'); }}><option value="NONE">Choose a project…</option>{writable.map((p) => <option key={p.id} value={p.id}>{p.key} · {p.name}</option>)}</MorphNativeSelect>{projects.isSuccess && !writable.length ? <p className="text-xs text-text-muted">You aren't a member of any active project, so you can't create tickets yet.</p> : null}</div>
          <div className="grid grid-cols-2 gap-3"><div className="space-y-1.5"><label className="text-sm text-text-secondary">Type</label><MorphNativeSelect aria-label="Type" className="w-full" value={type} onChange={(v) => setType(v as TaskType)}>{(Object.keys(typeLabel) as TaskType[]).map((t) => <option key={t} value={t}>{typeLabel[t]}</option>)}</MorphNativeSelect></div><div className="space-y-1.5"><label className="text-sm text-text-secondary">Priority</label><MorphNativeSelect aria-label="Priority" className="w-full" value={priority} onChange={(v) => setPriority(v as TaskPriority)}>{(Object.keys(taskPriorityLabel) as TaskPriority[]).map((p) => <option key={p} value={p}>{taskPriorityLabel[p]}</option>)}</MorphNativeSelect></div></div>
          <div className="space-y-1.5"><label htmlFor="tfm-title" className="text-sm text-text-secondary">Title</label><Input id="tfm-title" required minLength={2} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></div>
          <div className="space-y-1.5"><label className="text-sm text-text-secondary">Assignee</label><MorphNativeSelect aria-label="Assignee" className="w-full" value={assignee} onChange={setAssignee}><option value="NONE">Unassigned</option>{eligible.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</MorphNativeSelect></div>
          <div className="space-y-2 rounded-xl border border-border-subtle p-3"><label className="flex items-center gap-2 text-sm text-text-secondary"><input type="checkbox" className="size-4 accent-[var(--brand-primary)]" checked={include} onChange={(e) => setInclude(e.target.checked)} />Include an excerpt of the message in the description</label>{include ? <><label htmlFor="tfm-ex" className="sr-only">Excerpt</label><Textarea id="tfm-ex" rows={4} value={excerpt} onChange={(e) => setExcerpt(e.target.value)} /><p className="text-xs text-text-muted">Edit or trim this before sharing. Only what's in the box is saved.</p></> : <p className="text-xs text-text-muted">Not included. The ticket will only reference this conversation.</p>}</div>
          {audience.data ? <div className={`rounded-xl border p-3 text-sm ${need ? 'border-warning/40 bg-warning-muted/20' : 'border-border-subtle bg-bg-card/50'}`}>
            <p className="flex items-start gap-2 text-text-primary">{need ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" /> : null}<span>Visible to {audience.data.project.visibility === 'PRIVATE' ? `the ${audience.data.project.audience} members of ${audience.data.project.key}` : `everyone in the organization who can read ${audience.data.project.key} (${audience.data.project.audience} people)`}. This conversation ({channelLabel}) has {audience.data.channelAudience} {audience.data.channelAudience === 1 ? 'participant' : 'participants'}.</span></p>
            {need ? <label className="mt-2 flex items-start gap-2 text-text-secondary"><input type="checkbox" className="mt-0.5 size-4 accent-[var(--brand-primary)]" checked={ack} onChange={(e) => setAck(e.target.checked)} />I understand people outside this conversation will see the title{include && excerpt.trim() ? ' and excerpt' : ''}.</label> : null}</div> : null}
          {create.isError ? <p role="alert" className="text-sm text-danger">{create.error instanceof Error ? create.error.message : 'Could not create the ticket'}</p> : null}
          <DialogFooter><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!projectId || !title.trim() || audience.isLoading || (need && !ack) || create.isPending}>Create ticket</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
