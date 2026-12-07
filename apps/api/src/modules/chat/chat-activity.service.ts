import { Injectable } from '@nestjs/common';

// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { PrismaService } from '../../database/prisma.service';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { ChatEventsService } from './chat-events.service';

export const MAX_ACTIVITY_PER_MINUTE = 5;

/** Automated channel messages. They carry only the ticket key + event; titles are rendered per viewer, so private ticket content never leaks. */
@Injectable()
export class ChatActivityService {
  constructor(private readonly prisma: PrismaService, private readonly events: ChatEventsService) {}

  async ticketEvent(input: { organizationId: string; project: { id: string; chatChannelId: string | null; channelActivity: boolean }; taskId: string; key: string; event: 'created' | 'assigned' | 'status'; detail?: string; actorMembershipId: string }) {
    const { project } = input;
    if (!project.chatChannelId || !project.channelActivity) return null;
    const channel = await this.prisma.chatChannel.findFirst({ where: { id: project.chatChannelId, organizationId: input.organizationId, archivedAt: null, type: { not: 'DIRECT' } }, select: { id: true } });
    if (!channel) return null;
    const since = new Date(Date.now() - 60_000);
    // Throttle: at most N automated messages per project per minute, and no repeat of the same ticket+event within 10s.
    const recent = await this.prisma.chatMessage.findMany({ where: { channelId: channel.id, kind: 'TICKET_EVENT', createdAt: { gte: since }, meta: { path: ['projectId'], equals: project.id } }, select: { meta: true, createdAt: true } });
    if (recent.length >= MAX_ACTIVITY_PER_MINUTE) return null;
    if (recent.some((row) => { const meta = row.meta as { taskId?: string; event?: string } | null; return meta?.taskId === input.taskId && meta.event === input.event && Date.now() - row.createdAt.getTime() < 10_000; })) return null;
    return this.post(input.organizationId, channel.id, null, 'TICKET_EVENT', `${input.key} ${input.event === 'created' ? 'created' : input.event === 'assigned' ? 'assignment changed' : 'status changed'}`, { projectId: project.id, taskId: input.taskId, event: input.event, detail: input.detail ?? null, by: input.actorMembershipId });
  }

  /** Back-link on the source message (always posted, regardless of the project's activity setting). */
  ticketCreatedFromMessage(input: { organizationId: string; channelId: string; sourceMessageId: string; sourceParentId: string | null; taskId: string; key: string; actorMembershipId: string }) {
    return this.post(input.organizationId, input.channelId, input.sourceParentId ?? input.sourceMessageId, 'TICKET_CREATED', `${input.key} created from this message`, { taskId: input.taskId, by: input.actorMembershipId });
  }

  private async post(organizationId: string, channelId: string, parentId: string | null, kind: 'TICKET_EVENT' | 'TICKET_CREATED', body: string, meta: Record<string, string | null>) {
    const message = await this.prisma.chatMessage.create({ data: { organizationId, channelId, parentId, kind, body, meta, authorMembershipId: null } });
    this.events.publish({ organizationId, channelId, type: 'message.created', messageId: message.id, seq: message.seq.toString(), parentId });
    return message;
  }
}
