'use client';
/* global HTMLTextAreaElement, HTMLInputElement */

import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { CornerDownRight, Lock, Paperclip, Pencil, RotateCcw, Send, Ticket, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatTaskRelativeDate, taskStatusLabel } from '@/features/tasks/task-format';
import type { TaskStatus } from '@/features/tasks/task-api';
import { projectsApi } from '@/features/projects/projects-api';
import { chatApi, downloadAttachment, type Person, type Preview } from './chat-api';
import type { LocalMessage } from './use-chat';

const bytes = (n: number) => (n > 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function TicketChip({ preview }: { preview: Preview }) {
  if (preview.restricted) return <div className="mt-2 inline-flex items-center gap-2 rounded-lg border border-border-subtle px-3 py-2 text-xs text-text-muted"><Lock className="size-3.5" />Ticket link. You don't have access to this ticket.</div>;
  return (
    <Link href={`/projects?ticket=${preview.id}`} className="mt-2 flex max-w-md items-center gap-3 rounded-lg border border-border-default bg-bg-card px-3 py-2 outline-none hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-primary/60">
      <Ticket className="size-4 shrink-0 text-primary" /><span className="font-mono text-xs text-text-muted">{preview.key}</span><span className="min-w-0 flex-1 truncate text-sm text-text-primary">{preview.title}</span><span className="text-xs text-text-secondary">{taskStatusLabel[preview.status as TaskStatus] ?? preview.status}</span>
    </Link>
  );
}

/** Automated ticket messages carry only an id; the title is fetched with the viewer's own permissions. */
function SystemLine({ m, orgId }: { m: LocalMessage; orgId: string }) {
  const taskId = m.meta?.taskId ?? null;
  const ticket = useQuery({ queryKey: ['ticket', orgId, taskId], queryFn: () => projectsApi.ticket(orgId, taskId!), enabled: Boolean(taskId), retry: false, staleTime: 30_000 });
  return (
    <div className="flex items-center gap-2 py-1 pl-12 text-xs text-text-muted">
      <Ticket className="size-3.5" />
      {taskId ? <Link href={`/projects?ticket=${taskId}`} className="text-text-secondary underline-offset-2 hover:underline">{m.body}</Link> : m.body}
      {ticket.data ? <span className="truncate text-text-muted">· {ticket.data.title}</span> : null}
      <time dateTime={m.createdAt} className="ml-auto">{formatTaskRelativeDate(m.createdAt)}</time>
    </div>
  );
}

export function MessageItem({ m, orgId, me, canPost, canManage, canTicket, highlight, inThread, onReply, onEdit, onDelete, onTicket, onRetry, onDiscard }: {
  m: LocalMessage; orgId: string; me: string; canPost: boolean; canManage: boolean; canTicket: boolean; highlight: boolean; inThread: boolean;
  onReply: (m: LocalMessage) => void; onEdit: (m: LocalMessage, body: string) => Promise<void>; onDelete: (m: LocalMessage) => void; onTicket: (m: LocalMessage) => void; onRetry: (clientId: string) => void; onDiscard: (clientId: string) => void;
}) {
  const [editing, setEditing] = useState(false); const [draft, setDraft] = useState(m.body); const [err, setErr] = useState<string | null>(null);
  if (m.kind !== 'USER') return <li id={`m-${m.id}`}><SystemLine m={m} orgId={orgId} /></li>;
  const mine = m.author?.membershipId === me;
  const actionable = !m.local && !m.deleted;
  return (
    <li id={`m-${m.id}`} className={`group relative flex gap-3 rounded-lg px-3 py-1.5 transition-colors hover:bg-bg-hover/30 focus-within:bg-bg-hover/30 ${highlight ? 'bg-primary-muted/25' : ''} ${m.mentionsMe ? 'border-l-2 border-warning' : ''}`}>
      <span aria-hidden className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-muted text-sm font-medium text-primary">{(m.author?.name ?? '?').slice(0, 1).toUpperCase()}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2"><span className="text-sm font-medium text-text-primary">{m.author?.name ?? 'Former member'}</span><time dateTime={m.createdAt} className="text-xs text-text-muted">{new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>{m.editedAt && !m.deleted ? <span className="text-xs text-text-muted">(edited)</span> : null}</div>
        {m.deleted ? <p className="text-sm italic text-text-muted">{m.deletedByModerator ? 'Removed by a channel manager.' : 'This message was deleted.'}</p>
          : editing ? (
            <form className="mt-1 space-y-2" onSubmit={(e) => { e.preventDefault(); setErr(null); onEdit(m, draft).then(() => setEditing(false)).catch((x: unknown) => setErr(x instanceof Error ? x.message : 'Could not save')); }}>
              <label className="sr-only" htmlFor={`edit-${m.id}`}>Edit message</label>
              <textarea id={`edit-${m.id}`} autoFocus value={draft} maxLength={4000} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setEditing(false); }} className="w-full rounded-lg border border-border-default bg-bg-card p-2 text-sm text-text-primary outline-none focus-visible:border-primary" rows={3} />
              {err ? <p role="alert" className="text-xs text-danger">{err}</p> : null}
              <div className="flex gap-2"><Button size="xs" type="submit" disabled={!draft.trim()}>Save</Button><Button size="xs" variant="ghost" type="button" onClick={() => setEditing(false)}>Cancel</Button></div>
            </form>
          ) : <p className={`whitespace-pre-wrap break-words text-sm ${m.local === 'sending' ? 'text-text-muted' : 'text-text-secondary'}`}>{m.body}</p>}
        {m.attachments.map((a) => <button key={a.id} type="button" onClick={() => void downloadAttachment(orgId, m.channelId, a).catch(() => undefined)} className="mt-1 mr-2 inline-flex items-center gap-1.5 rounded-lg border border-border-subtle px-2 py-1 text-xs text-text-secondary outline-none hover:border-border-strong focus-visible:ring-2 focus-visible:ring-primary/60"><Paperclip className="size-3.5" />{a.fileName}<span className="text-text-muted">{bytes(a.size)}</span></button>)}
        {m.previews.map((p) => <TicketChip key={p.id} preview={p} />)}
        {m.tickets.map((t) => <TicketChip key={t.id} preview={{ ...t, restricted: false }} />)}
        {m.local === 'sending' ? <p className="text-xs text-text-muted">Sending…</p> : null}
        {m.local === 'failed' ? <p role="alert" className="mt-1 flex items-center gap-2 text-xs text-danger">Not sent{m.error ? `: ${m.error}` : ''}<button type="button" className="inline-flex items-center gap-1 underline" onClick={() => onRetry(m.clientId!)}><RotateCcw className="size-3" />Retry</button><button type="button" className="underline" onClick={() => onDiscard(m.clientId!)}>Discard</button></p> : null}
        {!inThread && m.replyCount > 0 ? <button type="button" onClick={() => onReply(m)} className="mt-1 inline-flex items-center gap-1 rounded text-xs text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary/60"><CornerDownRight className="size-3.5" />{m.replyCount} {m.replyCount === 1 ? 'reply' : 'replies'}</button> : null}
      </div>
      {actionable ? (
        <div role="toolbar" aria-label="Message actions" className="absolute -top-3 right-3 flex gap-0.5 rounded-lg border border-border-default bg-bg-elevated p-0.5 opacity-0 shadow-lg transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          {!inThread && canPost ? <Action label="Reply in thread" onClick={() => onReply(m)}><CornerDownRight className="size-3.5" /></Action> : null}
          {canTicket ? <Action label="Create ticket" onClick={() => onTicket(m)}><Ticket className="size-3.5" /></Action> : null}
          {mine && canPost ? <Action label="Edit message" onClick={() => { setDraft(m.body); setEditing(true); }}><Pencil className="size-3.5" /></Action> : null}
          {mine || canManage ? <Action label={mine ? 'Delete message' : 'Remove message as channel manager'} onClick={() => onDelete(m)}><Trash2 className="size-3.5" /></Action> : null}
        </div>
      ) : null}
    </li>
  );
}
const Action = ({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) => <button type="button" title={label} aria-label={label} onClick={onClick} className="flex size-7 items-center justify-center rounded-md text-text-secondary outline-none hover:bg-bg-hover hover:text-text-primary focus-visible:ring-2 focus-visible:ring-primary/60">{children}</button>;

type Attach = { id: string; fileName: string; mimeType: string; size: number };
export function Composer({ orgId, channelId, disabledReason, people, placeholder, onSend }: { orgId: string; channelId: string; disabledReason: string | null; people: Person[]; placeholder: string; onSend: (body: string, mentions: Person[], attachments: Attach[]) => void }) {
  const [text, setText] = useState(''); const [attachments, setAttachments] = useState<Attach[]>([]); const [mentions, setMentions] = useState<Person[]>([]);
  const [query, setQuery] = useState<string | null>(null); const [uploading, setUploading] = useState(false); const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null); const file = useRef<HTMLInputElement>(null);
  if (disabledReason) return <p className="border-t border-border-subtle px-4 py-3 text-sm text-text-muted">{disabledReason}</p>;
  const suggestions = query === null ? [] : people.filter((p) => p.name.toLowerCase().includes(query.toLowerCase())).slice(0, 6);
  const update = (value: string) => { setText(value); const caret = area.current?.selectionStart ?? value.length; const m = /(?:^|\s)@([\w.\- ]{0,30})$/.exec(value.slice(0, caret)); setQuery(m ? m[1]! : null); };
  const pick = (p: Person) => { const caret = area.current?.selectionStart ?? text.length; const before = text.slice(0, caret).replace(/@([\w.\- ]{0,30})$/, `@${p.name} `); setText(before + text.slice(caret)); setMentions((cur) => (cur.some((c) => c.membershipId === p.membershipId) ? cur : [...cur, p])); setQuery(null); area.current?.focus(); };
  const submit = () => { const body = text.trim(); if ((!body && !attachments.length) || uploading) return; onSend(body, mentions.filter((p) => body.includes(`@${p.name}`)), attachments); setText(''); setAttachments([]); setMentions([]); setQuery(null); setError(null); };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!suggestions.length) submit(); else pick(suggestions[0]!); } if (e.key === 'Escape') setQuery(null); };
  return (
    <div className="relative border-t border-border-subtle p-3">
      {suggestions.length ? <ul role="listbox" aria-label="Mention a member" className="absolute bottom-full left-3 z-10 mb-1 w-64 overflow-hidden rounded-xl border border-border-default bg-bg-elevated p-1 shadow-xl">{suggestions.map((p) => <li key={p.membershipId} role="option" aria-selected={false}><button type="button" onClick={() => pick(p)} className="w-full rounded-lg px-3 py-1.5 text-left text-sm text-text-secondary hover:bg-bg-hover focus-visible:ring-2 focus-visible:ring-primary/60">{p.name}</button></li>)}</ul> : null}
      {attachments.length ? <ul className="mb-2 flex flex-wrap gap-2">{attachments.map((a) => <li key={a.id} className="flex items-center gap-1.5 rounded-lg border border-border-subtle px-2 py-1 text-xs text-text-secondary"><Paperclip className="size-3.5" />{a.fileName}<button type="button" aria-label={`Remove ${a.fileName}`} onClick={() => setAttachments((cur) => cur.filter((c) => c.id !== a.id))}><X className="size-3.5" /></button></li>)}</ul> : null}
      {error ? <p role="alert" className="mb-2 text-xs text-danger">{error}</p> : null}
      <div className="flex items-end gap-2 rounded-xl border border-border-default bg-bg-card px-2 py-1.5 focus-within:border-primary">
        <input ref={file} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; setUploading(true); setError(null); chatApi.upload(orgId, channelId, f).then((a) => setAttachments((cur) => [...cur, a].slice(0, 5))).catch((x: unknown) => setError(x instanceof Error ? x.message : 'Upload failed')).finally(() => setUploading(false)); }} />
        <button type="button" aria-label="Attach a file (max 10 MB)" disabled={uploading || attachments.length >= 5} onClick={() => file.current?.click()} className="flex size-8 shrink-0 items-center justify-center rounded-lg text-text-muted outline-none hover:bg-bg-hover hover:text-text-primary focus-visible:ring-2 focus-visible:ring-primary/60 disabled:opacity-40"><Paperclip className="size-4" /></button>
        <label htmlFor={`composer-${channelId}`} className="sr-only">Message</label>
        <textarea ref={area} id={`composer-${channelId}`} rows={1} value={text} maxLength={4000} placeholder={placeholder} onChange={(e) => update(e.target.value)} onKeyDown={onKey} className="max-h-40 min-h-8 flex-1 resize-none bg-transparent py-1.5 text-sm text-text-primary outline-none placeholder:text-text-disabled" />
        <button type="button" aria-label="Send message" onClick={submit} disabled={(!text.trim() && !attachments.length) || uploading} className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:opacity-40"><Send className="size-4" /></button>
      </div>
      <p className="mt-1 text-[11px] text-text-disabled">Enter to send · Shift+Enter for a new line · @ to mention</p>
    </div>
  );
}
