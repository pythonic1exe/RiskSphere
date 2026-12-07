'use client';

import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { MorphNativeSelect } from '@/components/ui/morph-select';
import { Textarea } from '@/components/ui/textarea';
import { apiRequest } from '@/features/auth/auth-client';
import type { TaskPriority, TaskType } from '@/features/tasks/task-api';
import { taskPriorityLabel } from '@/features/tasks/task-format';
import { projectsApi, type Project, type ProjectRole, type ProjectVisibility } from './projects-api';
import { typeLabel } from './ticket-ui';

type Member = { id: string; name: string };
const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong');
function Row({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) { return <div className="space-y-1.5"><label htmlFor={htmlFor} className="text-sm text-text-secondary">{label}</label>{children}</div>; }

export function NewProjectDialog({ organizationId, open, onOpenChange, onCreated }: { organizationId: string; open: boolean; onOpenChange: (o: boolean) => void; onCreated: (p: Project) => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(''); const [key, setKey] = useState(''); const [description, setDescription] = useState(''); const [visibility, setVisibility] = useState<ProjectVisibility>('ORGANIZATION');
  const create = useMutation({ mutationFn: () => projectsApi.create(organizationId, { name, key, ...(description ? { description } : {}), visibility }), onSuccess: (p) => { void qc.invalidateQueries({ queryKey: ['projects', organizationId] }); setName(''); setKey(''); setDescription(''); onCreated(p); onOpenChange(false); } });
  const suggest = (value: string) => value.replace(/[^A-Za-z0-9 ]/g, '').split(' ').filter(Boolean).map((w) => w[0]).join('').toUpperCase().slice(0, 4);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="sm:max-w-md"><DialogHeader><DialogTitle>New project</DialogTitle><DialogDescription>Projects group tickets for a team or workstream. You become its manager.</DialogDescription></DialogHeader>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <Row label="Name" htmlFor="pn"><Input id="pn" required value={name} onChange={(e) => { setName(e.target.value); if (!key || key === suggest(name)) setKey(suggest(e.target.value)); }} /></Row>
        <Row label="Identifier (used in ticket numbers, like RSK-12)" htmlFor="pk"><Input id="pk" required pattern="[A-Z][A-Z0-9]{1,5}" title="2 to 6 capital letters or digits, starting with a letter" value={key} onChange={(e) => setKey(e.target.value.toUpperCase())} /></Row>
        <Row label="Description" htmlFor="pd"><Textarea id="pd" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></Row>
        <Row label="Who can see this project">
          <MorphNativeSelect aria-label="Visibility" className="w-full" value={visibility} onChange={(v) => setVisibility(v as ProjectVisibility)}><option value="ORGANIZATION">Everyone in the organization can read it</option><option value="PRIVATE">Only project members</option></MorphNativeSelect>
        </Row>
        {create.isError ? <p role="alert" className="text-sm text-danger">{errorText(create.error)}</p> : null}
        <DialogFooter><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" disabled={create.isPending}>Create project</Button></DialogFooter>
      </form></DialogContent></Dialog>
  );
}

export function NewTicketDialog({ organizationId, project, members, open, onOpenChange, onCreated }: { organizationId: string; project: Project; members: Member[]; open: boolean; onOpenChange: (o: boolean) => void; onCreated: (id: string) => void }) {
  const qc = useQueryClient();
  const [title, setTitle] = useState(''); const [description, setDescription] = useState(''); const [type, setType] = useState<TaskType>('TASK'); const [priority, setPriority] = useState<TaskPriority>('MEDIUM'); const [assignee, setAssignee] = useState('NONE'); const [due, setDue] = useState(''); const [labels, setLabels] = useState('');
  const eligible = project.visibility === 'PRIVATE' ? members.filter((m) => project.members?.some((pm) => pm.membershipId === m.id)) : members;
  const create = useMutation({
    mutationFn: () => projectsApi.createTicket(organizationId, project.id, { title, type, priority, ...(description ? { description } : {}), assigneeMembershipId: assignee === 'NONE' ? null : assignee, ...(due ? { dueDate: new Date(due).toISOString() } : {}), labels: labels.split(',').map((l) => l.trim()).filter(Boolean) }),
    onSuccess: (t) => { void qc.invalidateQueries({ queryKey: ['project-tickets', organizationId] }); setTitle(''); setDescription(''); setLabels(''); setDue(''); onOpenChange(false); onCreated(t.id); },
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg"><DialogHeader><DialogTitle>New ticket in {project.key}</DialogTitle><DialogDescription>Tickets are tasks with a project, so they show up in Tasks too.</DialogDescription></DialogHeader>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <Row label="Title" htmlFor="tt"><Input id="tt" required minLength={2} maxLength={200} autoFocus value={title} onChange={(e) => setTitle(e.target.value)} /></Row>
        <div className="grid grid-cols-2 gap-3"><Row label="Type"><MorphNativeSelect aria-label="Type" className="w-full" value={type} onChange={(v) => setType(v as TaskType)}>{(Object.keys(typeLabel) as TaskType[]).map((t) => <option key={t} value={t}>{typeLabel[t]}</option>)}</MorphNativeSelect></Row><Row label="Priority"><MorphNativeSelect aria-label="Priority" className="w-full" value={priority} onChange={(v) => setPriority(v as TaskPriority)}>{(Object.keys(taskPriorityLabel) as TaskPriority[]).map((p) => <option key={p} value={p}>{taskPriorityLabel[p]}</option>)}</MorphNativeSelect></Row></div>
        <div className="grid grid-cols-2 gap-3"><Row label="Assignee"><MorphNativeSelect aria-label="Assignee" className="w-full" value={assignee} onChange={setAssignee}><option value="NONE">Unassigned</option>{eligible.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</MorphNativeSelect></Row><Row label="Due date" htmlFor="td"><Input id="td" type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Row></div>
        <Row label="Labels (comma separated)" htmlFor="tl"><Input id="tl" value={labels} onChange={(e) => setLabels(e.target.value)} /></Row>
        <Row label="Description" htmlFor="tdesc"><Textarea id="tdesc" rows={4} value={description} onChange={(e) => setDescription(e.target.value)} /></Row>
        {create.isError ? <p role="alert" className="text-sm text-danger">{errorText(create.error)}</p> : null}
        <DialogFooter><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" disabled={create.isPending}>Create ticket</Button></DialogFooter>
      </form></DialogContent></Dialog>
  );
}

export function ProjectSettingsDialog({ organizationId, project, members, open, onOpenChange }: { organizationId: string; project: Project; members: Member[]; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['projects', organizationId] }); void qc.invalidateQueries({ queryKey: ['project', organizationId, project.id] }); };
  const [newMember, setNewMember] = useState(''); const [role, setRole] = useState<ProjectRole>('MEMBER');
  const channels = useQuery({ queryKey: ['chat-channels', organizationId], queryFn: () => apiRequest<{ data: Array<{ id: string; name: string; type: string }> }>(`/organizations/${organizationId}/chat/channels`), enabled: open });
  const run = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onSuccess: refresh });
  const can = project.permissions.canAdminister;
  const nonMembers = members.filter((m) => !project.members?.some((pm) => pm.membershipId === m.id));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl"><DialogHeader><DialogTitle>{project.name} settings</DialogTitle><DialogDescription>Project managers control membership and tickets. Owners and GRC Admins can administer projects but only read private ones they belong to.</DialogDescription></DialogHeader>
      {!can ? <p className="text-sm text-text-muted">Only project managers can change these settings.</p> : null}
      <section aria-labelledby="mem" className="space-y-2"><h3 id="mem" className="text-sm font-medium text-text-primary">Members</h3>
        <ul className="space-y-1.5">{project.members?.map((m) => <li key={m.membershipId} className="flex items-center gap-2 rounded-lg border border-border-subtle px-3 py-1.5 text-sm"><span className="min-w-0 flex-1 truncate text-text-secondary">{m.name}</span>{can ? <><MorphNativeSelect aria-label={`Role for ${m.name}`} value={m.role} onChange={(v) => run.mutate(() => projectsApi.setRole(organizationId, project.id, m.membershipId, v as ProjectRole))}><option value="MANAGER">Manager</option><option value="MEMBER">Member</option></MorphNativeSelect><Button size="xs" variant="ghost" onClick={() => run.mutate(() => projectsApi.removeMember(organizationId, project.id, m.membershipId))}>Remove</Button></> : <span className="text-xs text-text-muted">{m.role === 'MANAGER' ? 'Manager' : 'Member'}</span>}</li>)}</ul>
        {can ? <div className="flex gap-2"><MorphNativeSelect aria-label="Add member" className="min-w-0 flex-1" value={newMember || 'NONE'} onChange={(v) => setNewMember(v === 'NONE' ? '' : v)}><option value="NONE">Add a member…</option>{nonMembers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</MorphNativeSelect><MorphNativeSelect aria-label="New member role" value={role} onChange={(v) => setRole(v as ProjectRole)}><option value="MEMBER">Member</option><option value="MANAGER">Manager</option></MorphNativeSelect><Button disabled={!newMember} onClick={() => { run.mutate(() => projectsApi.addMember(organizationId, project.id, { membershipId: newMember, role })); setNewMember(''); }}>Add</Button></div> : null}
      </section>
      {can ? <>
        <section aria-labelledby="vis" className="space-y-2"><h3 id="vis" className="text-sm font-medium text-text-primary">Visibility</h3><MorphNativeSelect aria-label="Visibility" className="w-full" value={project.visibility} onChange={(v) => run.mutate(() => projectsApi.update(organizationId, project.id, { visibility: v as ProjectVisibility }))}><option value="ORGANIZATION">Everyone in the organization can read it</option><option value="PRIVATE">Only project members</option></MorphNativeSelect></section>
        <section aria-labelledby="chat" className="space-y-2"><h3 id="chat" className="text-sm font-medium text-text-primary">Chat channel</h3>
          <p className="text-xs text-text-muted">Optionally post ticket activity to a channel. Messages show only the ticket number and event; titles stay behind each viewer's own access. You must also manage the channel. Limited to {5} automated messages a minute.</p>
          <MorphNativeSelect aria-label="Connected channel" className="w-full" value={project.chatChannelId ?? 'NONE'} onChange={(v) => run.mutate(() => projectsApi.setChat(organizationId, project.id, { channelId: v === 'NONE' ? null : v }))}><option value="NONE">Not connected</option>{channels.data?.data.filter((c) => c.type !== 'DIRECT').map((c) => <option key={c.id} value={c.id}>#{c.name}</option>)}</MorphNativeSelect>
          {project.chatChannelId ? <label className="flex items-center gap-2 text-sm text-text-secondary"><input type="checkbox" className="size-4 accent-[var(--brand-primary)]" checked={Boolean(project.channelActivity)} onChange={(e) => run.mutate(() => projectsApi.setChat(organizationId, project.id, { channelActivity: e.target.checked }))} />Post ticket created, assigned and status changes</label> : null}
        </section>
        <section className="flex items-center justify-between border-t border-border-subtle pt-3"><span className="text-sm text-text-secondary">{project.archivedAt ? 'This project is archived.' : 'Archiving stops new tickets; existing tickets stay available.'}</span><Button variant="outline" size="sm" onClick={() => run.mutate(() => projectsApi.update(organizationId, project.id, { archived: !project.archivedAt }))}>{project.archivedAt ? 'Restore project' : 'Archive project'}</Button></section>
      </> : null}
      {run.isError ? <p role="alert" className="text-sm text-danger">{errorText(run.error)}</p> : null}
    </DialogContent></Dialog>
  );
}
