'use client';
/* global setTimeout, clearTimeout, navigator, AbortController */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/features/auth/auth-client';
import { chatApi, newClientId, openStream, type Message, type StreamEvent, type StreamStatus } from './chat-api';

/** One live connection per page. Reconnects with backoff, refreshes the token on 401, and tells listeners to resync after every (re)connect. */
export function useChatStream(orgId: string | undefined, onEvent: (e: StreamEvent) => void, onResync: () => void) {
  const [status, setStatus] = useState<StreamStatus>('connecting');
  const handlers = useRef({ onEvent, onResync });
  handlers.current = { onEvent, onResync };
  useEffect(() => {
    if (!orgId) return;
    const abort = new AbortController();
    let attempt = 0; let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      if (abort.signal.aborted) return;
      try {
        const result = await openStream(orgId, abort.signal, () => { attempt = 0; setStatus('live'); handlers.current.onResync(); }, (e) => handlers.current.onEvent(e));
        // A rejected token (expired access token): any authenticated call refreshes it, then we reconnect.
        if (result === 'unauthorized') await apiRequest(`/organizations/${orgId}/chat/channels`).catch(() => undefined);
      } catch { /* network error or aborted */ }
      if (abort.signal.aborted) return;
      setStatus(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'reconnecting');
      attempt += 1;
      timer = setTimeout(run, Math.min(15_000, 800 * 2 ** Math.min(attempt, 5)));
    };
    void run();
    const online = () => { clearTimeout(timer); void run(); };
    window.addEventListener('online', online);
    return () => { abort.abort(); clearTimeout(timer); window.removeEventListener('online', online); };
  }, [orgId]);
  return status;
}

export type LocalMessage = Message & { local?: 'sending' | 'failed'; error?: string };
const bySeq = (a: LocalMessage, b: LocalMessage) => (a.local && !b.local ? 1 : !a.local && b.local ? -1 : a.local ? a.createdAt.localeCompare(b.createdAt) : BigInt(a.seq) < BigInt(b.seq) ? -1 : 1);

/** Message list for a channel (parentId = thread). Handles paging, live merge, optimistic sends, retry with the same clientId. */
export function useMessages(orgId: string | undefined, channelId: string | null, parentId: string | null, me: { membershipId: string; name: string } | null) {
  const qc = useQueryClient();
  const [items, setItems] = useState<LocalMessage[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [hasMore, setHasMore] = useState(false);
  const itemsRef = useRef<LocalMessage[]>([]);
  const put = useCallback((next: LocalMessage[] | ((prev: LocalMessage[]) => LocalMessage[])) => { setItems((prev) => { const value = typeof next === 'function' ? next(prev) : next; itemsRef.current = value; return value; }); }, []);
  const merge = useCallback((incoming: Message[]) => put((prev) => {
    const map = new Map(prev.filter((m) => !m.local).map((m) => [m.id, m as LocalMessage]));
    for (const m of incoming) if (parentId ? m.parentId === parentId : m.parentId === null) map.set(m.id, m);
    const locals = prev.filter((m) => m.local && !incoming.some((i) => i.clientId && i.clientId === m.clientId));
    return [...map.values(), ...locals].sort(bySeq);
  }), [parentId, put]);

  const load = useCallback(async () => {
    if (!orgId || !channelId) return;
    try { const res = await chatApi.messages(orgId, channelId, { ...(parentId ? { parentId } : {}), limit: 50 }); put((prev) => [...res.data, ...prev.filter((m) => m.local)]); setHasMore(res.hasMore); setState('ready'); } catch { setState('error'); }
  }, [orgId, channelId, parentId, put]);
  useEffect(() => { put([]); setState('loading'); setHasMore(false); void load(); }, [load, put]);

  const older = useCallback(async () => {
    const first = itemsRef.current.find((m) => !m.local); if (!orgId || !channelId || !first) return;
    const res = await chatApi.messages(orgId, channelId, { before: first.seq, limit: 50 }); merge(res.data); setHasMore(res.hasMore);
  }, [orgId, channelId, merge]);
  /** Catch up on everything newer than the last message we hold (used after reconnect and on live events). */
  const catchUp = useCallback(async () => {
    if (!orgId || !channelId) return;
    for (let i = 0; i < 10; i++) {
      const last = [...itemsRef.current].reverse().find((m) => !m.local);
      const res = await chatApi.messages(orgId, channelId, last ? { after: last.seq, limit: 100 } : { limit: 50 });
      merge(res.data); if (!res.hasMore || !last) break;
    }
  }, [orgId, channelId, merge]);
  const refreshOne = useCallback(async (id: string) => { if (!orgId) return; try { merge([await chatApi.message(orgId, id)]); } catch { /* lost access or gone */ } }, [orgId, merge]);

  const deliver = useCallback(async (local: LocalMessage, payload: { body: string; mentions: string[]; attachmentIds: string[] }) => {
    if (!orgId || !channelId) return;
    try {
      const saved = await chatApi.send(orgId, channelId, { clientId: local.clientId!, body: payload.body, mentions: payload.mentions, attachmentIds: payload.attachmentIds, ...(parentId ? { parentId } : {}) });
      put((prev) => [...prev.filter((m) => m.clientId !== local.clientId || !m.local).filter((m) => m.id !== saved.id), saved].sort(bySeq));
      void qc.invalidateQueries({ queryKey: ['chat-channels', orgId] });
    } catch (e) { put((prev) => prev.map((m) => (m.clientId === local.clientId && m.local ? { ...m, local: 'failed', error: e instanceof Error ? e.message : 'Not sent' } : m))); }
  }, [orgId, channelId, parentId, put, qc]);
  const send = useCallback((body: string, mentions: Array<{ membershipId: string; name: string }>, attachments: Array<{ id: string; fileName: string; mimeType: string; size: number }>) => {
    if (!channelId || !me) return;
    const local: LocalMessage = { id: `local-${newClientId()}`, seq: '0', channelId, parentId, kind: 'USER', clientId: newClientId(), author: { membershipId: me.membershipId, name: me.name }, body, meta: null, createdAt: new Date().toISOString(), editedAt: null, deleted: false, deletedByModerator: false, mentions, mentionsMe: false, replyCount: 0, attachments, tickets: [], previews: [], local: 'sending' };
    put((prev) => [...prev, local]);
    void deliver(local, { body, mentions: mentions.map((m) => m.membershipId), attachmentIds: attachments.map((a) => a.id) });
  }, [channelId, me, parentId, put, deliver]);
  /** Retry reuses the same clientId, so a send that actually reached the server is never duplicated. */
  const retry = useCallback((clientId: string) => { const local = itemsRef.current.find((m) => m.clientId === clientId && m.local); if (!local) return; put((prev) => prev.map((m) => (m.clientId === clientId ? { ...m, local: 'sending' } : m))); void deliver(local, { body: local.body, mentions: local.mentions.map((m) => m.membershipId), attachmentIds: local.attachments.map((a) => a.id) }); }, [deliver, put]);
  const discard = useCallback((clientId: string) => put((prev) => prev.filter((m) => m.clientId !== clientId)), [put]);
  return { items, state, hasMore, older, catchUp, refreshOne, send, retry, discard, merge, reload: load, put };
}
