'use client';
/* global setTimeout, clearTimeout, URLSearchParams */

import { useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderKanban, Lock, Plus, Search, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MorphNativeSelect } from '@/components/ui/morph-select';
import { Skeleton } from '@/components/ui/skeleton';
import { isOrgAdmin, isReadOnly, useActiveOrganization } from '@/features/collab/use-organization';
import { DashboardShell } from '@/features/dashboard/dashboard-shell';
import type { Task, TaskListResponse, TaskPriority, TaskStatus, TaskType } from '@/features/tasks/task-api';
import { taskPriorityLabel, taskStatusLabel } from '@/features/tasks/task-format';
import { NewProjectDialog, NewTicketDialog, ProjectSettingsDialog } from './project-dialogs';
import { projectsApi, STATUS_NEEDS_REASON, NEXT_STATUS, type Project, type TicketFilters } from './projects-api';
import { TicketSheet } from './ticket-sheet';
import { Board, TicketList, typeLabel } from './ticket-ui';

const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong');

export function ProjectsPage() {
  const router = useRouter();
  const params = useSearchParams();
  const org = useActiveOrganization();
  const organization = org.data;
  const orgId = organization?.id;
  const roles = organization?.roles;
  const projectId = params.get('project');
  const ticketId = params.get('ticket');
  const [creating, setCreating] = useState(false);

  const projects = useQuery({ queryKey: ['projects', orgId], queryFn: () => projectsApi.list(orgId!), enabled: Boolean(orgId) });
  const members = useQuery({ queryKey: ['org-members', orgId], queryFn: () => projectsApi.members(orgId!), enabled: Boolean(orgId), staleTime: 60_000 });
  // A shared ticket link (?ticket=) opens the ticket and selects its project.
  const linked = useQuery({ queryKey: ['ticket', orgId, ticketId], queryFn: () => projectsApi.ticket(orgId!, ticketId!), enabled: Boolean(orgId && ticketId && !projectId), retry: false });
  const selectedId = projectId ?? linked.data?.projectId ?? null;
  const go = (next: { project?: string | null; ticket?: string | null }) => {
    const q = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(next)) v ? q.set(k, v) : q.delete(k);
    router.replace(`/projects${q.size ? `?${q}` : ''}`);
  };
  const list = projects.data?.data ?? [];
  const selected = list.find((p) => p.id === selectedId) ?? null;
  const memberOptions = useMemo(() => (members.data?.data ?? []).map((m) => ({ id: m.id, name: m.name || m.email })), [members.data]);

  if (!organization) return <DashboardShell organizationName="RiskSphere" title="Projects"><p className="py-16 text-center text-sm text-text-muted">Loading your workspace…</p></DashboardShell>;
  return (
    <DashboardShell organizationName={organization.name} title="Projects" description="Plan and track work as tickets, with discussion and history in one place."
      headerActions={isOrgAdmin(roles) ? <Button onClick={() => setCreating(true)}><Plus className="size-4" />New project</Button> : null}>
      <div className="grid gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
        <nav aria-label="Projects" className="space-y-1.5 lg:sticky lg:top-6 lg:self-start">
          {projects.isLoading ? <><Skeleton className="h-14 rounded-xl" /><Skeleton className="h-14 rounded-xl" /></> : null}
          {projects.isError ? <p role="alert" className="rounded-xl border border-danger/30 bg-danger-muted/20 p-3 text-sm text-danger">Couldn't load projects. <button className="underline" onClick={() => void projects.refetch()}>Retry</button></p> : null}
          {list.map((p) => (
            <button key={p.id} type="button" aria-current={p.id === selectedId ? 'page' : undefined} onClick={() => go({ project: p.id, ticket: null })}
              className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/60 ${p.id === selectedId ? 'border-primary/50 bg-primary-muted/30' : 'border-border-subtle bg-bg-card/40 hover:bg-bg-hover/50'}`}>
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-bg-hover font-mono text-[11px] text-text-secondary">{p.key}</span>
              <span className="min-w-0 flex-1"><span className="block truncate text-sm text-text-primary">{p.name}</span><span className="block text-xs text-text-muted">{p.accessible ? `${p.memberCount ?? 0} members${p.archivedAt ? ' · archived' : ''}` : 'Private · you are not a member'}</span></span>
              {p.visibility === 'PRIVATE' ? <Lock aria-label="Private project" className="size-3.5 text-text-muted" /> : null}
            </button>
          ))}
          {!projects.isLoading && !list.length ? <div className="rounded-xl border border-dashed border-border-default p-5 text-center text-sm text-text-muted"><FolderKanban className="mx-auto mb-2 size-5" />{isOrgAdmin(roles) ? 'No projects yet. Create one to start tracking tickets.' : 'No projects are shared with you yet. Ask an Owner or GRC Admin to add you.'}</div> : null}
        </nav>

        <section aria-live="polite">
          {selected ? (selected.accessible ? <Workspace key={selected.id} organizationId={organization.id} projectSummary={selected} members={memberOptions} readOnly={isReadOnly(roles)} ticketId={ticketId} onTicket={(t) => go({ ticket: t, project: selected.id })} onSource={(channelId, messageId) => router.push(`/chat?channel=${channelId}${messageId ? `&message=${messageId}` : ''}`)} />
            : <AdminOnlyProject project={selected} members={memberOptions} organizationId={organization.id} />)
            : selectedId || ticketId ? (linked.isError ? <p role="alert" className="rounded-2xl border border-border-subtle p-8 text-center text-sm text-text-muted">That ticket isn't available to you. It may be in a private project or may have been removed.</p> : <p className="p-8 text-sm text-text-muted">Loading…</p>)
            : <div className="rounded-2xl border border-dashed border-border-default p-12 text-center text-sm text-text-muted">Choose a project to see its board and tickets.</div>}
        </section>
      </div>
      <NewProjectDialog organizationId={organization.id} open={creating} onOpenChange={setCreating} onCreated={(p) => go({ project: p.id })} />
    </DashboardShell>
  );
}

function AdminOnlyProject({ project, members, organizationId }: { project: Project; members: Array<{ id: string; name: string }>; organizationId: string }) {
  const qc = useQueryClient();
  const join = useMutation({ mutationFn: (membershipId: string) => projectsApi.addMember(organizationId, project.id, { membershipId, role: 'MANAGER' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['projects', organizationId] }) });
  const me = useActiveOrganization().data?.membershipId;
  return <div className="rounded-2xl border border-border-subtle p-8 text-center"><Lock className="mx-auto mb-3 size-5 text-text-muted" /><h2 className="text-base text-text-primary">{project.name} is private</h2><p className="mx-auto mt-1 max-w-md text-sm text-text-muted">As an administrator you can manage who belongs to it, but its tickets are only visible to its members. Adding yourself is recorded as a membership change.</p>{me && members.length ? <Button className="mt-4" disabled={join.isPending} onClick={() => join.mutate(me)}>Add me as a manager</Button> : null}{join.isError ? <p role="alert" className="mt-2 text-sm text-danger">{errorText(join.error)}</p> : null}</div>;
}

function Workspace({ organizationId, projectSummary, members, readOnly, ticketId, onTicket, onSource }: { organizationId: string; projectSummary: Project; members: Array<{ id: string; name: string }>; readOnly: boolean; ticketId: string | null; onTicket: (id: string | null) => void; onSource: (channelId: string, messageId: string | null) => void }) {
  const qc = useQueryClient();
  const detail = useQuery({ queryKey: ['project', organizationId, projectSummary.id], queryFn: () => projectsApi.get(organizationId, projectSummary.id), initialData: projectSummary });
  const project = detail.data;
  const [view, setView] = useState<'board' | 'list'>('board');
  const [search, setSearch] = useState(''); const [debounced, setDebounced] = useState('');
  const [status, setStatus] = useState('ALL'); const [priority, setPriority] = useState('ALL'); const [type, setType] = useState('ALL'); const [assignee, setAssignee] = useState('ALL'); const [label, setLabel] = useState('');
  const [newTicket, setNewTicket] = useState(false); const [settings, setSettings] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reasonFor, setReasonFor] = useState<{ task: Task; status: TaskStatus } | null>(null); const [reason, setReason] = useState('');
  useEffect(() => { const t = setTimeout(() => setDebounced(search), 300); return () => clearTimeout(t); }, [search]);
  const filters: TicketFilters = { ...(debounced ? { search: debounced } : {}), ...(status !== 'ALL' ? { status: status as TaskStatus } : {}), ...(priority !== 'ALL' ? { priority: priority as TaskPriority } : {}), ...(type !== 'ALL' ? { type: type as TaskType } : {}), ...(assignee !== 'ALL' ? { assigneeMembershipId: assignee } : {}), ...(label.trim() ? { label: label.trim().toLowerCase() } : {}) };
  const key = ['project-tickets', organizationId, project.id, filters];
  const tickets = useQuery({ queryKey: key, queryFn: () => projectsApi.tickets(organizationId, project.id, filters), placeholderData: (p) => p, refetchInterval: 20_000 });
  const filtered = Object.keys(filters).length > 0;

  // Optimistic board move with rollback when the server rejects it (stale status, missing permission, lifecycle rules).
  const move = useMutation({
    mutationFn: (v: { task: Task; status: TaskStatus; reason?: string }) => projectsApi.transition(organizationId, v.task.id, { status: v.status, expectedStatus: v.task.status, ...(v.reason ? { reason: v.reason } : {}) }),
    onMutate: async (v) => { await qc.cancelQueries({ queryKey: ['project-tickets', organizationId, project.id] }); const previous = qc.getQueryData<TaskListResponse>(key); if (previous) qc.setQueryData<TaskListResponse>(key, { ...previous, data: previous.data.map((t) => (t.id === v.task.id ? { ...t, status: v.status } : t)) }); setNotice(null); return { previous }; },
    onError: (error, _v, ctx) => { if (ctx?.previous) qc.setQueryData(key, ctx.previous); setNotice(`Couldn't move the ticket: ${errorText(error)}`); },
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['project-tickets', organizationId, project.id] }); void qc.invalidateQueries({ queryKey: ['ticket', organizationId] }); setReasonFor(null); setReason(''); },
  });
  const requestMove = (task: Task, next: TaskStatus) => {
    if (!NEXT_STATUS[task.status].includes(next)) { setNotice(`${task.ticketKey} can't go straight from ${taskStatusLabel[task.status]} to ${taskStatusLabel[next]}.`); return; }
    if (STATUS_NEEDS_REASON.includes(next)) { setReasonFor({ task, status: next }); return; }
    move.mutate({ task, status: next });
  };
  const data = tickets.data?.data ?? [];
  const canCreate = project.permissions.canWrite && !project.archivedAt && !readOnly;
  const clear = () => { setSearch(''); setStatus('ALL'); setPriority('ALL'); setType('ALL'); setAssignee('ALL'); setLabel(''); };

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1"><h2 className="flex items-center gap-2 text-xl text-text-primary"><span className="rounded-md bg-bg-hover px-2 py-0.5 font-mono text-xs text-text-secondary">{project.key}</span>{project.name}{project.visibility === 'PRIVATE' ? <Lock aria-label="Private project" className="size-4 text-text-muted" /> : null}</h2>{project.description ? <p className="mt-1 max-w-2xl text-sm text-text-muted">{project.description}</p> : null}{project.archivedAt ? <p className="mt-1 text-sm text-warning">Archived: no new tickets.</p> : null}</div>
        <Button variant="outline" onClick={() => setSettings(true)}><Settings2 className="size-4" />Members & settings</Button>
        {canCreate ? <Button onClick={() => setNewTicket(true)}><Plus className="size-4" />New ticket</Button> : null}
      </header>
      {readOnly ? <p className="rounded-lg border border-border-subtle bg-bg-card/50 px-3 py-2 text-sm text-text-muted">You have read-only access. You can browse tickets but not change them.</p> : !project.permissions.canWrite ? <p className="rounded-lg border border-border-subtle bg-bg-card/50 px-3 py-2 text-sm text-text-muted">You can read this project but aren't a member, so you can't change tickets. Ask a project manager to add you.</p> : null}

      <div role="search" className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1"><Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-text-muted" /><Input aria-label="Search tickets" className="pl-8" placeholder="Search tickets" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <MorphNativeSelect aria-label="Status filter" value={status} onChange={setStatus}><option value="ALL">Any status</option>{(Object.keys(taskStatusLabel) as TaskStatus[]).map((s) => <option key={s} value={s}>{taskStatusLabel[s]}</option>)}</MorphNativeSelect>
        <MorphNativeSelect aria-label="Priority filter" value={priority} onChange={setPriority}><option value="ALL">Any priority</option>{(Object.keys(taskPriorityLabel) as TaskPriority[]).map((p) => <option key={p} value={p}>{taskPriorityLabel[p]}</option>)}</MorphNativeSelect>
        <MorphNativeSelect aria-label="Type filter" value={type} onChange={setType}><option value="ALL">Any type</option>{(Object.keys(typeLabel) as TaskType[]).map((t) => <option key={t} value={t}>{typeLabel[t]}</option>)}</MorphNativeSelect>
        <MorphNativeSelect aria-label="Assignee filter" value={assignee} onChange={setAssignee}><option value="ALL">Anyone</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</MorphNativeSelect>
        <Input aria-label="Label filter" className="w-32" placeholder="Label" value={label} onChange={(e) => setLabel(e.target.value)} />
        {filtered ? <Button variant="ghost" size="sm" onClick={clear}>Clear filters</Button> : null}
        <div role="group" aria-label="View" className="ml-auto flex rounded-lg border border-border-default p-0.5">{(['board', 'list'] as const).map((v) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={`rounded-md px-3 py-1 text-xs capitalize outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${view === v ? 'bg-primary-muted text-text-primary' : 'text-text-muted hover:text-text-primary'}`}>{v}</button>)}</div>
      </div>

      {notice ? <p role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-muted/20 px-3 py-2 text-sm text-warning">{notice}<button type="button" className="text-xs underline" onClick={() => setNotice(null)}>Dismiss</button></p> : null}
      {tickets.isError ? <p role="alert" className="rounded-xl border border-danger/30 bg-danger-muted/20 p-4 text-sm text-danger">Couldn't load tickets. <button className="underline" onClick={() => void tickets.refetch()}>Retry</button></p>
        : tickets.isLoading ? <div className="grid gap-3 lg:grid-cols-5">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-56 rounded-2xl" />)}</div>
        : !data.length ? <div className="rounded-2xl border border-dashed border-border-default p-12 text-center text-sm text-text-muted">{filtered ? 'No tickets match these filters.' : canCreate ? 'No tickets yet. Create the first one to start the board.' : 'No tickets yet.'}{canCreate && !filtered ? <div className="mt-4"><Button onClick={() => setNewTicket(true)}>New ticket</Button></div> : null}</div>
        : view === 'board' ? <Board tickets={data} onOpen={onTicket} onMove={requestMove} /> : <TicketList tickets={data} onOpen={onTicket} />}

      {reasonFor ? (
        <form className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-md space-y-2 rounded-xl border border-border-default bg-bg-elevated p-4 shadow-2xl" onSubmit={(e) => { e.preventDefault(); if (reason.trim()) move.mutate({ task: reasonFor.task, status: reasonFor.status, reason }); }}>
          <label htmlFor="move-reason" className="text-sm text-text-primary">{reasonFor.status === 'BLOCKED' ? `What is blocking ${reasonFor.task.ticketKey}?` : reasonFor.status === 'CANCELLED' ? `Why cancel ${reasonFor.task.ticketKey}?` : `Why reopen ${reasonFor.task.ticketKey}?`}</label>
          <Input id="move-reason" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="flex gap-2"><Button type="submit" size="sm" disabled={!reason.trim()}>Confirm</Button><Button type="button" size="sm" variant="ghost" onClick={() => { setReasonFor(null); setReason(''); }}>Cancel</Button></div>
        </form>
      ) : null}

      <TicketSheet organizationId={organizationId} taskId={ticketId} members={members} readOnly={readOnly} onClose={() => onTicket(null)} onOpenSource={(channelId, messageId) => onSource(channelId, messageId)} />
      <NewTicketDialog organizationId={organizationId} project={project} members={members} open={newTicket} onOpenChange={setNewTicket} onCreated={onTicket} />
      <ProjectSettingsDialog organizationId={organizationId} project={project} members={members} open={settings} onOpenChange={setSettings} />
    </div>
  );
}
