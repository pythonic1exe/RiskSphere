'use client';
/* global setTimeout, clearTimeout, document */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Hash, Info, Lock, MessageSquarePlus, Plus, Search, Wifi, WifiOff, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { isReadOnly, useActiveOrganization } from '@/features/collab/use-organization';
import { DashboardShell } from '@/features/dashboard/dashboard-shell';
import { projectsApi } from '@/features/projects/projects-api';
import { chatApi, type Channel, type Message, type StreamEvent, type StreamStatus } from './chat-api';
import { BrowseDialog, ManageChannelDialog, NewChannelDialog, NewDirectDialog } from './chat-dialogs';
import { Composer, MessageItem } from './message-ui';
import { TicketFromMessageDialog } from './ticket-from-message';
import { useChatStream, useMessages, type LocalMessage } from './use-chat';

const channelLabel = (c: Pick<Channel, 'type' | 'name'>) => (c.type === 'DIRECT' ? c.name ?? 'Direct message' : `#${c.name}`);

export function ChatPage() {
  const router = useRouter(); const params = useSearchParams(); const qc = useQueryClient();
  const org = useActiveOrganization().data; const orgId = org?.id; const readOnly = isReadOnly(org?.roles);
  const channelId = params.get('channel'); const focusMessage = params.get('message');
  const [pane, setPane] = useState<'list' | 'chat'>(channelId ? 'chat' : 'list');
  const [thread, setThread] = useState<LocalMessage | null>(null);
  const [dialog, setDialog] = useState<null | 'new' | 'browse' | 'dm' | 'manage'>(null);
  const [ticketFor, setTicketFor] = useState<Message | null>(null);
  const [toast, setToast] = useState<{ text: string; href?: string } | null>(null);
  const [filter, setFilter] = useState('');

  const members = useQuery({ queryKey: ['org-members', orgId], queryFn: () => projectsApi.members(orgId!), enabled: Boolean(orgId), staleTime: 60_000 });
  const memberOptions = useMemo(() => (members.data?.data ?? []).map((m) => ({ id: m.id, name: m.name || m.email })), [members.data]);
  const meId = org?.membershipId ?? '';
  const meName = memberOptions.find((m) => m.id === meId)?.name ?? 'You';
  const channels = useQuery({ queryKey: ['chat-channels', orgId], queryFn: () => chatApi.channels(orgId!), enabled: Boolean(orgId) });
  const detail = useQuery({ queryKey: ['chat-channel', orgId, channelId], queryFn: () => chatApi.channel(orgId!, channelId!), enabled: Boolean(orgId && channelId), retry: false });
  const current = channels.data?.data.find((c) => c.id === channelId);
  const me = useMemo(() => (meId ? { membershipId: meId, name: meName } : null), [meId, meName]);

  const main = useMessages(orgId, channelId && detail.data?.permissions.canRead ? channelId : null, null, me);
  const replies = useMessages(orgId, channelId && thread ? channelId : null, thread?.id ?? null, me);
  const latest = useRef({ main, replies, thread, channelId });
  latest.current = { main, replies, thread, channelId };

  // ---- live events ---------------------------------------------------------
  const invalidateTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const refreshLists = useCallback(() => { clearTimeout(invalidateTimer.current); invalidateTimer.current = setTimeout(() => void qc.invalidateQueries({ queryKey: ['chat-channels', orgId] }), 250); }, [qc, orgId]);
  const onEvent = useCallback((e: StreamEvent) => {
    refreshLists();
    const cur = latest.current;
    if (e.type === 'channel.updated' || e.type === 'channel.removed') { void qc.invalidateQueries({ queryKey: ['chat-channel', orgId, e.channelId] }); void qc.invalidateQueries({ queryKey: ['chat-discover', orgId] }); return; }
    if (e.channelId !== cur.channelId) return;
    if (e.parentId) { if (cur.thread?.id === e.parentId) void (e.type === 'message.created' ? cur.replies.catchUp() : e.messageId ? cur.replies.refreshOne(e.messageId) : undefined); void cur.main.refreshOne(e.parentId); return; }
    if (e.type === 'message.created') void cur.main.catchUp(); else if (e.messageId) void cur.main.refreshOne(e.messageId);
  }, [qc, orgId, refreshLists]);
  // After any (re)connect, reload what was missed while disconnected.
  const onResync = useCallback(() => { void qc.invalidateQueries({ queryKey: ['chat-channels', orgId] }); void qc.invalidateQueries({ queryKey: ['chat-channel', orgId] }); const cur = latest.current; if (cur.channelId) { void cur.main.catchUp().catch(() => undefined); if (cur.thread) void cur.replies.catchUp().catch(() => undefined); } }, [qc, orgId]);
  const status: StreamStatus = useChatStream(orgId, onEvent, onResync);

  // ---- selection, read state, scrolling ---------------------------------------
  const select = (id: string | null, message?: string | null) => { setThread(null); setPane(id ? 'chat' : 'list'); router.replace(id ? `/chat?channel=${id}${message ? `&message=${message}` : ''}` : '/chat'); };
  const readMarker = useRef<{ channel: string | null; seq: bigint }>({ channel: null, seq: 0n });
  if (channelId && current && readMarker.current.channel !== channelId) readMarker.current = { channel: channelId, seq: BigInt(current.lastReadSeq) };
  const lastReal = [...main.items].reverse().find((m) => !m.local);
  const marked = useRef<string>('0');
  useEffect(() => { marked.current = '0'; }, [channelId]);
  useEffect(() => {
    if (!orgId || !channelId || !lastReal || document.visibilityState === 'hidden' || !detail.data?.permissions.canRead) return;
    if (BigInt(lastReal.seq) > BigInt(marked.current) && BigInt(lastReal.seq) > BigInt(current?.lastReadSeq ?? '0')) { marked.current = lastReal.seq; void chatApi.read(orgId, channelId, lastReal.seq).then(refreshLists).catch(() => undefined); }
  }, [orgId, channelId, lastReal?.seq, current?.lastReadSeq, detail.data?.permissions.canRead, refreshLists]);
  const scroller = useRef<HTMLDivElement>(null); const stick = useRef(true);
  useEffect(() => { const el = scroller.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [main.items.length, main.state, channelId]);
  const focused = useRef<string | null>(null);
  useEffect(() => { // deep link to a message (from a ticket): page back until it is loaded, then scroll to it
    if (!focusMessage || main.state !== 'ready' || focused.current === focusMessage) return;
    const el = document.getElementById(`m-${focusMessage}`);
    if (el) { focused.current = focusMessage; stick.current = false; el.scrollIntoView({ block: 'center' }); return; }
    if (orgId) chatApi.message(orgId, focusMessage).then((m) => { if (m.parentId) { focused.current = focusMessage; void chatApi.message(orgId, m.parentId).then((p) => setThread(p)); } else if (main.hasMore) void main.older(); else focused.current = focusMessage; }).catch(() => { focused.current = focusMessage; setToast({ text: 'That message is no longer available.' }); });
  }, [focusMessage, main.state, main.items.length]);

  const people = useMemo(() => (detail.data?.type === 'PUBLIC' ? memberOptions.map((m) => ({ membershipId: m.id, name: m.name })) : (detail.data?.members ?? []).filter((m) => m.status === 'ACTIVE')), [detail.data, memberOptions]);
  const canPost = Boolean(detail.data?.permissions.canPost);
  const sendDisabled = !detail.data ? 'Loading…' : readOnly ? 'You have read-only access to chat, so you can read but not post.' : detail.data.archivedAt ? 'This channel is archived and read-only.' : !canPost ? "You can't post in this conversation." : null;
  const grouped = useMemo(() => { const all = (channels.data?.data ?? []).filter((c) => channelLabel(c).toLowerCase().includes(filter.toLowerCase())); return { channels: all.filter((c) => c.type !== 'DIRECT'), dms: all.filter((c) => c.type === 'DIRECT') }; }, [channels.data, filter]);

  async function editMessage(m: LocalMessage, body: string) { const names = people.filter((p) => body.includes(`@${p.name}`)).map((p) => p.membershipId); const saved = await chatApi.edit(orgId!, m.id, body, names); (m.parentId ? replies : main).merge([saved]); }
  async function deleteMessage(m: LocalMessage) { if (!window.confirm(m.author?.membershipId === meId ? 'Delete this message? This cannot be undone.' : 'Remove this message from the channel? The author will see it was removed by a channel manager.')) return; try { await chatApi.remove(orgId!, m.id); await (m.parentId ? replies : main).refreshOne(m.id); } catch (e) { setToast({ text: e instanceof Error ? e.message : 'Could not delete the message.' }); } }

  if (!org) return <DashboardShell organizationName="RiskSphere" title="Chat"><p className="py-16 text-center text-sm text-text-muted">Loading your workspace…</p></DashboardShell>;
  const title = detail.data ? (detail.data.type === 'DIRECT' ? detail.data.name ?? 'Direct message' : `#${detail.data.name}`) : current ? channelLabel(current) : 'Chat';
  const canManageFlag = Boolean(detail.data?.permissions.canManage);

  return (
    <DashboardShell fullBleed organizationName={org.name} title="Chat">
      <div className="relative grid h-full min-h-0 overflow-hidden lg:grid-cols-[17rem_minmax(0,1fr)]" data-testid="chat-shell">
        {/* conversation list */}
        <aside aria-label="Conversations" className={`${pane === 'chat' ? 'hidden lg:flex' : 'flex'} min-h-0 flex-col border-r border-border-subtle bg-bg-card/30`}>
          <div className="space-y-2 p-3"><div className="relative"><Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-text-muted" /><input aria-label="Filter conversations" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter" className="h-8 w-full rounded-lg border border-border-default bg-bg-card pl-8 pr-2 text-sm text-text-primary outline-none focus-visible:border-primary" /></div></div>
          <nav className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2 pb-3">
            {channels.isLoading ? <div className="space-y-2 px-1"><Skeleton className="h-8" /><Skeleton className="h-8" /><Skeleton className="h-8" /></div> : channels.isError ? <p role="alert" className="px-2 text-sm text-danger">Couldn't load conversations. <button className="underline" onClick={() => void channels.refetch()}>Retry</button></p> : null}
            <Section title="Channels" action={!readOnly ? { label: 'New channel', onClick: () => setDialog('new') } : undefined}>
              {grouped.channels.map((c) => <ConvLink key={c.id} c={c} active={c.id === channelId} onSelect={() => select(c.id)} />)}
              <button type="button" onClick={() => setDialog('browse')} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-text-muted outline-none hover:bg-bg-hover/50 hover:text-text-primary focus-visible:ring-2 focus-visible:ring-primary/60"><Hash className="size-4" />Browse channels</button>
            </Section>
            <Section title="Direct messages" action={!readOnly ? { label: 'New direct message', onClick: () => setDialog('dm') } : undefined}>{grouped.dms.map((c) => <ConvLink key={c.id} c={c} active={c.id === channelId} onSelect={() => select(c.id)} />)}{!grouped.dms.length && !channels.isLoading ? <p className="px-2 text-xs text-text-muted">No direct messages yet.</p> : null}</Section>
          </nav>
          <ConnectionBadge status={status} />
        </aside>

        {/* conversation */}
        <section aria-label="Conversation" className={`${pane === 'list' ? 'hidden lg:flex' : 'flex'} min-h-0 min-w-0 flex-col`}>
          {!channelId ? <div className="m-auto max-w-xs p-6 text-center text-sm text-text-muted"><MessageSquarePlus className="mx-auto mb-2 size-6" />Pick a channel or start a direct message.{!channels.isLoading && !channels.data?.data.length ? <p className="mt-2">You're not in any channels yet. Browse public channels to join one.</p> : null}</div>
            : detail.isError ? <div className="m-auto max-w-sm p-6 text-center text-sm text-text-muted"><Lock className="mx-auto mb-2 size-5" />This conversation isn't available. It may be private, or you may have been removed.<div className="mt-3"><Button variant="outline" size="sm" onClick={() => select(null)}>Back to conversations</Button></div></div>
            : (
              <>
                <header className="flex items-center gap-2 border-b border-border-subtle px-4 py-2.5">
                  <button type="button" aria-label="Back to conversations" className="rounded-md p-1 text-text-secondary hover:bg-bg-hover lg:hidden" onClick={() => setPane('list')}><ArrowLeft className="size-4" /></button>
                  <div className="min-w-0 flex-1"><h2 className="flex items-center gap-1.5 truncate text-sm font-medium text-text-primary">{detail.data?.type === 'PRIVATE' ? <Lock aria-label="Private channel" className="size-3.5 text-text-muted" /> : null}{title}{detail.data?.archivedAt ? <span className="rounded bg-bg-hover px-1.5 text-[11px] text-text-muted">Archived</span> : null}</h2>{detail.data?.description ? <p className="truncate text-xs text-text-muted">{detail.data.description}</p> : null}</div>
                  <Button variant="ghost" size="sm" aria-label="Channel details and members" onClick={() => setDialog('manage')}><Info className="size-4" />{detail.data ? detail.data.members.length : ''}</Button>
                </header>
                {status !== 'live' ? <p role="status" className="border-b border-warning/30 bg-warning-muted/20 px-4 py-1.5 text-xs text-warning">{status === 'offline' ? "You're offline. Messages will send when the connection returns." : 'Reconnecting… new messages will appear when the connection is back.'}</p> : null}
                {detail.data && !detail.data.joined ? <div className="m-auto p-6 text-center text-sm text-text-muted"><p>Join this public channel to read and post messages.</p><Button className="mt-3" onClick={() => void chatApi.join(orgId!, channelId).then(() => { void qc.invalidateQueries({ queryKey: ['chat-channel', orgId, channelId] }); refreshLists(); })}>Join channel</Button></div> : (
                  <div className="flex min-h-0 flex-1">
                    <div className="flex min-w-0 flex-1 flex-col">
                      <div ref={scroller} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }} className="min-h-0 flex-1 overflow-y-auto py-3">
                        {main.state === 'loading' ? <div className="space-y-3 px-4"><Skeleton className="h-12" /><Skeleton className="h-12" /><Skeleton className="h-12" /></div> : main.state === 'error' ? <p role="alert" className="px-4 text-sm text-danger">Couldn't load messages. <button className="underline" onClick={() => void main.reload()}>Retry</button></p> : (
                          <>
                            {main.hasMore ? <div className="mb-2 text-center"><Button variant="ghost" size="sm" onClick={() => { stick.current = false; void main.older(); }}>Load earlier messages</Button></div> : null}
                            {!main.items.length ? <p className="px-6 py-10 text-center text-sm text-text-muted">No messages yet. Say hello.</p> : null}
                            <ul aria-live="polite" aria-label="Messages" className="space-y-0.5">
                              {main.items.map((m, i) => { const first = readMarker.current.channel === channelId && BigInt(m.seq) > readMarker.current.seq && m.author?.membershipId !== meId && !m.local && !main.items.slice(0, i).some((p) => !p.local && BigInt(p.seq) > readMarker.current.seq && p.author?.membershipId !== meId); return (
                                <div key={m.id}>{first ? <li role="separator" aria-label="New messages" className="my-2 flex items-center gap-2 px-4 text-xs text-primary"><span className="h-px flex-1 bg-primary/40" />New<span className="h-px flex-1 bg-primary/40" /></li> : null}
                                  <MessageItem m={m} orgId={org.id} me={meId} canPost={canPost} canManage={canManageFlag} canTicket={!readOnly} highlight={focusMessage === m.id} inThread={false} onReply={(msg) => setThread(msg)} onEdit={editMessage} onDelete={deleteMessage} onTicket={setTicketFor} onRetry={main.retry} onDiscard={main.discard} /></div>); })}
                            </ul>
                          </>
                        )}
                      </div>
                      <Composer orgId={org.id} channelId={channelId} people={people} disabledReason={sendDisabled} placeholder={`Message ${title}`} onSend={(body, mentions, attachments) => { stick.current = true; main.send(body, mentions, attachments); }} />
                    </div>
                    {thread ? (
                      <aside aria-label="Thread" className="absolute inset-0 z-20 flex min-h-0 flex-col bg-bg-app lg:static lg:inset-auto lg:w-[22rem] lg:border-l lg:border-border-subtle">
                        <header className="flex items-center justify-between border-b border-border-subtle px-4 py-2.5"><h3 className="text-sm font-medium text-text-primary">Thread</h3><button type="button" aria-label="Close thread" className="rounded-md p-1 text-text-secondary hover:bg-bg-hover" onClick={() => setThread(null)}><X className="size-4" /></button></header>
                        <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto py-2">
                          <MessageItem m={thread} orgId={org.id} me={meId} canPost={false} canManage={false} canTicket={false} highlight={false} inThread onReply={() => undefined} onEdit={editMessage} onDelete={deleteMessage} onTicket={setTicketFor} onRetry={() => undefined} onDiscard={() => undefined} />
                          <li role="separator" className="px-4 py-1 text-xs text-text-muted">{replies.items.length} {replies.items.length === 1 ? 'reply' : 'replies'}</li>
                          {replies.items.map((m) => <MessageItem key={m.id} m={m} orgId={org.id} me={meId} canPost={canPost} canManage={canManageFlag} canTicket={!readOnly} highlight={focusMessage === m.id} inThread onReply={() => undefined} onEdit={editMessage} onDelete={deleteMessage} onTicket={setTicketFor} onRetry={replies.retry} onDiscard={replies.discard} />)}
                        </ul>
                        <Composer orgId={org.id} channelId={channelId} people={people} disabledReason={sendDisabled} placeholder="Reply in thread" onSend={(body, mentions, attachments) => replies.send(body, mentions, attachments)} />
                      </aside>
                    ) : null}
                  </div>
                )}
              </>
            )}
        </section>
      </div>
      {toast ? <p role="status" className="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-xl border border-border-default bg-bg-elevated px-4 py-3 text-sm text-text-primary shadow-2xl">{toast.text}{toast.href ? <a className="text-primary underline" href={toast.href}>Open</a> : null}<button type="button" aria-label="Dismiss" onClick={() => setToast(null)}><X className="size-4" /></button></p> : null}
      <NewChannelDialog orgId={org.id} members={memberOptions} me={meId} open={dialog === 'new'} onOpenChange={(o) => setDialog(o ? 'new' : null)} onCreated={(id) => select(id)} />
      <BrowseDialog orgId={org.id} open={dialog === 'browse'} onOpenChange={(o) => setDialog(o ? 'browse' : null)} onJoined={(id) => select(id)} />
      <NewDirectDialog orgId={org.id} members={memberOptions} me={meId} open={dialog === 'dm'} onOpenChange={(o) => setDialog(o ? 'dm' : null)} onOpened={(id) => select(id)} />
      {detail.data ? <ManageChannelDialog key={detail.data.id + detail.data.members.length} orgId={org.id} channel={detail.data} members={memberOptions} me={meId} open={dialog === 'manage'} onOpenChange={(o) => setDialog(o ? 'manage' : null)} onLeft={() => select(null)} /> : null}
      <TicketFromMessageDialog orgId={org.id} message={ticketFor} channelLabel={title} members={memberOptions} onClose={() => setTicketFor(null)} onCreated={(id, key) => { setTicketFor(null); setToast({ text: `${key ?? 'Ticket'} created and linked to the message.`, href: `/projects?ticket=${id}` }); void (ticketFor && ticketFor.parentId ? replies.refreshOne(ticketFor.id) : ticketFor ? main.refreshOne(ticketFor.id) : undefined); }} />
    </DashboardShell>
  );
}

function Section({ title, action, children }: { title: string; action?: { label: string; onClick: () => void } | undefined; children: ReactNode }) {
  return <section><div className="mb-1 flex items-center justify-between px-2"><h3 className="text-xs text-text-muted">{title}</h3>{action ? <button type="button" aria-label={action.label} title={action.label} onClick={action.onClick} className="rounded p-0.5 text-text-muted outline-none hover:bg-bg-hover hover:text-text-primary focus-visible:ring-2 focus-visible:ring-primary/60"><Plus className="size-3.5" /></button> : null}</div><div className="space-y-0.5">{children}</div></section>;
}
function ConvLink({ c, active, onSelect }: { c: Channel; active: boolean; onSelect: () => void }) {
  const unread = c.unreadCount > 0;
  return (
    <button type="button" aria-current={active ? 'page' : undefined} onClick={onSelect} className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${active ? 'bg-primary-muted/40 text-text-primary' : unread ? 'text-text-primary hover:bg-bg-hover/50' : 'text-text-muted hover:bg-bg-hover/50 hover:text-text-primary'}`}>
      {c.type === 'PRIVATE' ? <Lock aria-hidden className="size-3.5 shrink-0" /> : null}
      <span className={`min-w-0 flex-1 truncate ${unread ? 'font-medium' : ''}`}>{channelLabel(c)}{c.archivedAt ? ' (archived)' : ''}{c.peerInactive ? ' (inactive)' : ''}</span>
      {unread ? <span aria-label={`${c.unreadCount} unread${c.mentionCount ? `, ${c.mentionCount} mentions` : ''}`} className={`rounded-full px-1.5 text-[11px] ${c.mentionCount ? 'bg-warning text-bg-base' : 'bg-primary text-primary-foreground'}`}>{c.unreadCount > 99 ? '99+' : c.unreadCount}</span> : null}
    </button>
  );
}
function ConnectionBadge({ status }: { status: StreamStatus }) {
  const live = status === 'live';
  return <p role="status" className="flex items-center gap-2 border-t border-border-subtle px-3 py-2 text-xs text-text-muted">{live ? <Wifi className="size-3.5 text-success" /> : <WifiOff className="size-3.5 text-warning" />}{status === 'live' ? 'Live' : status === 'connecting' ? 'Connecting…' : status === 'offline' ? 'Offline' : 'Reconnecting…'}</p>;
}
