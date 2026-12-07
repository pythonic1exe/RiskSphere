'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { MorphNativeSelect } from '@/components/ui/morph-select';
import { Textarea } from '@/components/ui/textarea';
import { chatApi, type ChannelDetail } from './chat-api';

type Member = { id: string; name: string };
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');

export function NewChannelDialog({ orgId, members, me, open, onOpenChange, onCreated }: { orgId: string; members: Member[]; me: string; open: boolean; onOpenChange: (o: boolean) => void; onCreated: (id: string) => void }) {
  const qc = useQueryClient();
  const [type, setType] = useState<'PUBLIC' | 'PRIVATE'>('PUBLIC'); const [name, setName] = useState(''); const [description, setDescription] = useState(''); const [picked, setPicked] = useState<string[]>([]);
  const create = useMutation({ mutationFn: () => chatApi.create(orgId, { type, name, ...(description ? { description } : {}), ...(type === 'PRIVATE' ? { memberIds: picked } : {}) }), onSuccess: (c) => { void qc.invalidateQueries({ queryKey: ['chat-channels', orgId] }); setName(''); setDescription(''); setPicked([]); onOpenChange(false); onCreated(c.id); } });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-md"><DialogHeader><DialogTitle>New channel</DialogTitle><DialogDescription>Public channels can be found and joined by anyone in the organization. Private channels are invite-only.</DialogDescription></DialogHeader>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <div className="space-y-1.5"><label className="text-sm text-text-secondary">Visibility</label><MorphNativeSelect aria-label="Visibility" className="w-full" value={type} onChange={(v) => setType(v as 'PUBLIC' | 'PRIVATE')}><option value="PUBLIC">Public: anyone can join</option><option value="PRIVATE">Private: invited members only</option></MorphNativeSelect></div>
        <div className="space-y-1.5"><label htmlFor="cn" className="text-sm text-text-secondary">Name</label><Input id="cn" required minLength={2} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. q3-access-review" /></div>
        <div className="space-y-1.5"><label htmlFor="cd" className="text-sm text-text-secondary">Description</label><Textarea id="cd" rows={2} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} /></div>
        {type === 'PRIVATE' ? <fieldset className="space-y-1"><legend className="text-sm text-text-secondary">Invite members</legend><div className="max-h-40 overflow-y-auto rounded-lg border border-border-subtle p-1">{members.filter((m) => m.id !== me).map((m) => <label key={m.id} className="flex items-center gap-2 rounded px-2 py-1 text-sm text-text-secondary hover:bg-bg-hover"><input type="checkbox" className="size-4 accent-[var(--brand-primary)]" checked={picked.includes(m.id)} onChange={(e) => setPicked((cur) => (e.target.checked ? [...cur, m.id] : cur.filter((x) => x !== m.id)))} />{m.name}</label>)}</div></fieldset> : null}
        {create.isError ? <p role="alert" className="text-sm text-danger">{errorText(create.error)}</p> : null}
        <DialogFooter><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" disabled={create.isPending}>Create channel</Button></DialogFooter>
      </form></DialogContent></Dialog>
  );
}

export function BrowseDialog({ orgId, open, onOpenChange, onJoined }: { orgId: string; open: boolean; onOpenChange: (o: boolean) => void; onJoined: (id: string) => void }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['chat-discover', orgId], queryFn: () => chatApi.discover(orgId), enabled: open });
  const join = useMutation({ mutationFn: (id: string) => chatApi.join(orgId, id), onSuccess: (c) => { void qc.invalidateQueries({ queryKey: ['chat-channels', orgId] }); void qc.invalidateQueries({ queryKey: ['chat-discover', orgId] }); onOpenChange(false); onJoined(c.id); } });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="sm:max-w-md"><DialogHeader><DialogTitle>Browse channels</DialogTitle><DialogDescription>Public channels you haven't joined yet.</DialogDescription></DialogHeader>
      {list.isLoading ? <p className="text-sm text-text-muted">Loading…</p> : list.isError ? <p role="alert" className="text-sm text-danger">Couldn't load channels.</p> : !list.data?.data.length ? <p className="text-sm text-text-muted">You've joined every public channel.</p> : <ul className="space-y-2">{list.data.data.map((c) => <li key={c.id} className="flex items-center gap-3 rounded-xl border border-border-subtle p-3"><div className="min-w-0 flex-1"><p className="truncate text-sm text-text-primary">#{c.name}</p><p className="truncate text-xs text-text-muted">{c.description || `${c.memberCount} members`}</p></div><Button size="sm" disabled={join.isPending} onClick={() => join.mutate(c.id)}>Join</Button></li>)}</ul>}
      {join.isError ? <p role="alert" className="text-sm text-danger">{errorText(join.error)}</p> : null}
    </DialogContent></Dialog>
  );
}

export function NewDirectDialog({ orgId, members, me, open, onOpenChange, onOpened }: { orgId: string; members: Member[]; me: string; open: boolean; onOpenChange: (o: boolean) => void; onOpened: (id: string) => void }) {
  const qc = useQueryClient(); const [q, setQ] = useState('');
  const start = useMutation({ mutationFn: (id: string) => chatApi.direct(orgId, id), onSuccess: (c) => { void qc.invalidateQueries({ queryKey: ['chat-channels', orgId] }); onOpenChange(false); onOpened(c.id); } });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="sm:max-w-sm"><DialogHeader><DialogTitle>New direct message</DialogTitle><DialogDescription>Message a colleague in this organization.</DialogDescription></DialogHeader>
      <Input aria-label="Search people" placeholder="Search people" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="max-h-64 space-y-1 overflow-y-auto">{members.filter((m) => m.id !== me && m.name.toLowerCase().includes(q.toLowerCase())).map((m) => <li key={m.id}><button type="button" disabled={start.isPending} onClick={() => start.mutate(m.id)} className="w-full rounded-lg px-3 py-2 text-left text-sm text-text-secondary outline-none hover:bg-bg-hover focus-visible:ring-2 focus-visible:ring-primary/60">{m.name}</button></li>)}</ul>
      {start.isError ? <p role="alert" className="text-sm text-danger">{errorText(start.error)}</p> : null}
    </DialogContent></Dialog>
  );
}

export function ManageChannelDialog({ orgId, channel, members, me, open, onOpenChange, onLeft }: { orgId: string; channel: ChannelDetail; members: Member[]; me: string; open: boolean; onOpenChange: (o: boolean) => void; onLeft: () => void }) {
  const qc = useQueryClient();
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['chat-channel', orgId, channel.id] }); void qc.invalidateQueries({ queryKey: ['chat-channels', orgId] }); };
  const [name, setName] = useState(channel.name ?? ''); const [description, setDescription] = useState(channel.description ?? ''); const [add, setAdd] = useState('');
  const run = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onSuccess: refresh });
  const can = channel.permissions.canManage;
  const isDm = channel.type === 'DIRECT';
  return (
    <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg"><DialogHeader><DialogTitle>{isDm ? 'Conversation details' : `#${channel.name}`}</DialogTitle><DialogDescription>{isDm ? 'Direct messages are only visible to the two people in them.' : can ? 'Channel managers manage members and settings, and can remove messages from this channel.' : 'Members of this channel.'}</DialogDescription></DialogHeader>
      {can && !isDm ? <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); run.mutate(() => chatApi.update(orgId, channel.id, { name, description: description || null })); }}><Input aria-label="Channel name" value={name} onChange={(e) => setName(e.target.value)} /><Textarea aria-label="Channel description" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /><Button size="sm" type="submit">Save details</Button></form> : channel.description ? <p className="text-sm text-text-secondary">{channel.description}</p> : null}
      <section aria-labelledby="cm"><h3 id="cm" className="mb-2 text-sm font-medium text-text-primary">Members ({channel.members.length})</h3>
        <ul className="space-y-1.5">{channel.members.map((m) => <li key={m.membershipId} className="flex items-center gap-2 rounded-lg border border-border-subtle px-3 py-1.5 text-sm"><span className="min-w-0 flex-1 truncate text-text-secondary">{m.name}{m.membershipId === me ? ' (you)' : ''}{m.status !== 'ACTIVE' ? ' · inactive' : ''}</span>{m.role === 'MANAGER' ? <span className="text-xs text-text-muted">Manager</span> : null}{can && !isDm && m.membershipId !== me ? <><Button size="xs" variant="ghost" onClick={() => run.mutate(() => chatApi.addMember(orgId, channel.id, m.membershipId, m.role === 'MANAGER' ? 'MEMBER' : 'MANAGER'))}>{m.role === 'MANAGER' ? 'Make member' : 'Make manager'}</Button><Button size="xs" variant="ghost" onClick={() => run.mutate(() => chatApi.removeMember(orgId, channel.id, m.membershipId))}>Remove</Button></> : null}</li>)}</ul>
        {can && !isDm ? <div className="mt-2 flex gap-2"><MorphNativeSelect aria-label="Add member" className="min-w-0 flex-1" value={add || 'NONE'} onChange={(v) => setAdd(v === 'NONE' ? '' : v)}><option value="NONE">Add a member…</option>{members.filter((m) => !channel.members.some((cm) => cm.membershipId === m.id)).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</MorphNativeSelect><Button disabled={!add} onClick={() => { run.mutate(() => chatApi.addMember(orgId, channel.id, add)); setAdd(''); }}>Add</Button></div> : null}
      </section>
      {!isDm ? <section className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3">
        <Button variant="outline" size="sm" onClick={() => run.mutate(async () => { await chatApi.removeMember(orgId, channel.id, me); onOpenChange(false); onLeft(); })}>Leave channel</Button>
        {can ? <Button variant="outline" size="sm" onClick={() => run.mutate(() => chatApi.update(orgId, channel.id, { archived: !channel.archivedAt }))}>{channel.archivedAt ? 'Restore channel' : 'Archive channel'}</Button> : null}
      </section> : null}
      {run.isError ? <p role="alert" className="text-sm text-danger">{errorText(run.error)}</p> : null}
    </DialogContent></Dialog>
  );
}
