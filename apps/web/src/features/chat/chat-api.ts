/* global File, URL, AbortSignal, setTimeout, URLSearchParams, document */
import { ApiError, apiRequest, getSession } from '@/features/auth/auth-client';

export type ChannelType = 'PUBLIC' | 'PRIVATE' | 'DIRECT';
export type Channel = { id: string; type: ChannelType; name: string | null; description: string | null; archivedAt: string | null; role: 'MANAGER' | 'MEMBER'; peerMembershipId: string | null; peerInactive: boolean; lastReadSeq: string; latestSeq: string; unreadCount: number; mentionCount: number; memberCount: number };
export type ChannelDetail = { id: string; type: ChannelType; name: string | null; description: string | null; archivedAt: string | null; joined: boolean; permissions: { canRead: boolean; canPost: boolean; canManage: boolean }; members: Array<{ membershipId: string; name: string; role: 'MANAGER' | 'MEMBER'; status: string }> };
export type Person = { membershipId: string; name: string };
export type TicketCard = { id: string; title: string; status: string; key: string | null };
export type Preview = ({ restricted: false } & TicketCard) | { restricted: true; id: string };
export type Message = {
  id: string; seq: string; channelId: string; parentId: string | null; kind: 'USER' | 'TICKET_EVENT' | 'TICKET_CREATED'; clientId: string | null; author: Person | null; body: string; meta: Record<string, string | null> | null;
  createdAt: string; editedAt: string | null; deleted: boolean; deletedByModerator: boolean; mentions: Person[]; mentionsMe: boolean; replyCount: number;
  attachments: Array<{ id: string; fileName: string; mimeType: string; size: number }>; tickets: TicketCard[]; previews: Preview[];
};
export type Audience = { channelType: ChannelType; channelAudience: number; project: { key: string; name: string; visibility: string; audience: number }; widerThanSource: boolean; requiresAcknowledgement: boolean };

const base = (org: string) => `/organizations/${org}/chat`;
const json = (method: string, body?: unknown) => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
export const newClientId = () => globalThis.crypto.randomUUID();

export const chatApi = {
  channels: (org: string) => apiRequest<{ data: Channel[] }>(`${base(org)}/channels`),
  discover: (org: string) => apiRequest<{ data: Array<{ id: string; name: string; description: string | null; memberCount: number }> }>(`${base(org)}/channels/discover`),
  channel: (org: string, id: string) => apiRequest<ChannelDetail>(`${base(org)}/channels/${id}`),
  create: (org: string, body: { type: 'PUBLIC' | 'PRIVATE'; name: string; description?: string; memberIds?: string[] }) => apiRequest<{ id: string }>(`${base(org)}/channels`, json('POST', body)),
  direct: (org: string, membershipId: string) => apiRequest<{ id: string }>(`${base(org)}/direct`, json('POST', { membershipId })),
  join: (org: string, id: string) => apiRequest<ChannelDetail>(`${base(org)}/channels/${id}/join`, json('POST')),
  update: (org: string, id: string, body: { name?: string; description?: string | null; archived?: boolean }) => apiRequest<ChannelDetail>(`${base(org)}/channels/${id}`, json('PATCH', body)),
  addMember: (org: string, id: string, membershipId: string, role?: 'MANAGER' | 'MEMBER') => apiRequest<ChannelDetail>(`${base(org)}/channels/${id}/members`, json('POST', { membershipId, ...(role ? { role } : {}) })),
  removeMember: (org: string, id: string, membershipId: string) => apiRequest<{ ok: true }>(`${base(org)}/channels/${id}/members/${membershipId}`, json('DELETE')),
  messages: (org: string, id: string, q: { before?: string; after?: string; parentId?: string; limit?: number } = {}) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(q)) if (v !== undefined) p.set(k, String(v)); return apiRequest<{ data: Message[]; hasMore: boolean }>(`${base(org)}/channels/${id}/messages?${p}`); },
  message: (org: string, id: string) => apiRequest<Message>(`${base(org)}/messages/${id}`),
  send: (org: string, id: string, body: { clientId: string; body: string; parentId?: string; mentions?: string[]; attachmentIds?: string[] }) => apiRequest<Message>(`${base(org)}/channels/${id}/messages`, json('POST', body)),
  edit: (org: string, id: string, body: string, mentions: string[]) => apiRequest<Message>(`${base(org)}/messages/${id}`, json('PATCH', { body, mentions })),
  remove: (org: string, id: string) => apiRequest<{ ok: true }>(`${base(org)}/messages/${id}`, json('DELETE')),
  read: (org: string, id: string, seq: string) => apiRequest<{ ok: true }>(`${base(org)}/channels/${id}/read`, json('POST', { seq })),
  upload: (org: string, id: string, file: File) => { const form = new globalThis.FormData(); form.set('file', file); return apiRequest<{ id: string; fileName: string; mimeType: string; size: number }>(`${base(org)}/channels/${id}/attachments`, { method: 'POST', body: form }); },
  audience: (org: string, messageId: string, projectId: string) => apiRequest<Audience>(`/organizations/${org}/chat/messages/${messageId}/ticket-audience?projectId=${projectId}`),
  createTicket: (org: string, messageId: string, body: { projectId: string; type: string; title: string; description?: string; priority: string; assigneeMembershipId?: string | null; acknowledgeAudience?: boolean }) => apiRequest<{ id: string; ticketKey: string | null }>(`/organizations/${org}/chat/messages/${messageId}/ticket`, json('POST', body)),
};

// shortcut: attachments are fetched with the bearer token and opened as a blob (they are never public URLs).
const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000/api/v1'; // eslint-disable-line no-undef
export async function downloadAttachment(org: string, channelId: string, att: { id: string; fileName: string }) {
  const res = await globalThis.fetch(`${apiBase}${base(org)}/channels/${channelId}/attachments/${att.id}`, { headers: { Authorization: `Bearer ${getSession()?.tokens.accessToken ?? ''}` } });
  if (!res.ok) throw new ApiError('Attachment is no longer available', res.status);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a'); a.href = url; a.download = att.fileName; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export type StreamStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';
export type StreamEvent = { type: string; channelId: string; messageId?: string; seq?: string; parentId?: string | null };

/** Opens the authenticated SSE stream (fetch, so the bearer header is sent). Resolves when the connection ends. */
export async function openStream(org: string, signal: AbortSignal, onOpen: () => void, onEvent: (e: StreamEvent) => void): Promise<'closed' | 'unauthorized'> {
  const res = await globalThis.fetch(`${apiBase}${base(org)}/stream`, { headers: { Authorization: `Bearer ${getSession()?.tokens.accessToken ?? ''}`, Accept: 'text/event-stream' }, signal });
  if (res.status === 401) return 'unauthorized';
  if (!res.ok || !res.body) throw new ApiError('Stream failed', res.status);
  onOpen();
  const reader = res.body.getReader(); const decoder = new globalThis.TextDecoder(); let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return 'closed';
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf('\n\n')) >= 0) {
      const frame = buffer.slice(0, idx); buffer = buffer.slice(idx + 2);
      const event = /^event: (.*)$/m.exec(frame)?.[1]; const data = /^data: (.*)$/m.exec(frame)?.[1];
      if (event === 'close') return 'closed';
      if (!event && data) { try { onEvent(JSON.parse(data) as StreamEvent); } catch { /* ignore malformed frame */ } }
    }
  }
}
