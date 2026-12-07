import { HttpException, HttpStatus } from '@nestjs/common';

export const MAX_MESSAGE_LENGTH = 4000;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_MESSAGE = 5;
// Allowlist only: no HTML/SVG/script/executable types.
export const ALLOWED_ATTACHMENT_MIME = new Set([
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'text/plain', 'text/csv',
  'application/zip', 'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);
export const INLINE_MIME = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

export const dmKey = (a: string, b: string) => [a, b].sort().join(':');

const TICKET_LINK = /\/projects\?[^\s]*?ticket=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;
export function extractTicketIds(body: string, limit = 3): string[] {
  const ids = new Set<string>();
  for (const match of body.matchAll(TICKET_LINK)) { ids.add(match[1]!.toLowerCase()); if (ids.size >= limit) break; }
  return [...ids];
}

/** In-memory sliding window (single API process). shortcut: not shared across instances; use Redis/DB if the API is scaled out. */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  check(key: string, max: number, windowMs: number, now = Date.now()) {
    const recent = (this.hits.get(key) ?? []).filter((at) => now - at < windowMs);
    if (recent.length >= max) { this.hits.set(key, recent); throw new HttpException('Too many requests, slow down', HttpStatus.TOO_MANY_REQUESTS); }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (!v.some((at) => now - at < windowMs)) this.hits.delete(k);
  }
}
