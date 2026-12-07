import { Injectable } from '@nestjs/common';
import type { BeforeApplicationShutdown } from '@nestjs/common';
import { EventEmitter } from 'node:events';

export type ChatEventType = 'message.created' | 'message.updated' | 'message.deleted' | 'channel.updated' | 'channel.removed' | 'read';
export type ChatEvent = { organizationId: string; channelId: string; type: ChatEventType; messageId?: string; seq?: string; parentId?: string | null; targetMembershipId?: string };

/** Live events are only hints derived from persisted rows; clients re-fetch authorized data over REST. shortcut: in-process bus, scale-out needs Postgres LISTEN/NOTIFY. */
@Injectable()
export class ChatEventsService implements BeforeApplicationShutdown {
  private readonly bus = new EventEmitter().setMaxListeners(0);
  private readonly closers = new Set<() => void>();
  publish(event: ChatEvent) { this.bus.emit('event', event); }
  subscribe(listener: (event: ChatEvent) => void) { this.bus.on('event', listener); return () => this.bus.off('event', listener); }

  /** Open SSE streams would otherwise keep the HTTP server (and a graceful shutdown) alive forever. */
  trackStream(close: () => void) { this.closers.add(close); return () => this.closers.delete(close); }
  beforeApplicationShutdown() { for (const close of [...this.closers]) close(); }
}
