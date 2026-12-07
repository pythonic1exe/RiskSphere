import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { OrganizationAccess } from '../../common/auth/auth.types';
// Nest uses the runtime constructor token for dependency injection.
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { PrismaService } from '../../database/prisma.service';
import { isReadOnlyMember, visibleTaskWhere } from '../projects/project-permissions';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { ChatEventsService } from './chat-events.service';
import type { ChannelMemberDto, CreateChannelDto, EditMessageDto, MessagesQueryDto, SendMessageDto, UpdateChannelDto } from './dto/chat.dto';
import { dmKey, extractTicketIds, MAX_MESSAGE_LENGTH, RateLimiter } from './chat.utils';

const ORG_ADMIN = ['OWNER', 'GRC_ADMIN'];
const limiter = new RateLimiter();

@Injectable()
export class ChatService {
  constructor(private readonly prisma: PrismaService, private readonly events: ChatEventsService) {}

  // ---- access -------------------------------------------------------------
  /** Loads a channel in the caller's org. Non-members of PRIVATE/DIRECT channels get 404 (existence is not revealed). */
  async channelAccess(access: OrganizationAccess, channelId: string, opts: { allowPublicPreview?: boolean } = {}) {
    const channel = await this.prisma.chatChannel.findFirst({ where: { id: channelId, organizationId: access.organization.id } });
    if (!channel) throw new NotFoundException('Channel not found');
    const member = await this.prisma.chatChannelMember.findUnique({ where: { channelId_membershipId: { channelId, membershipId: access.membership.id } } });
    if (!member && !(opts.allowPublicPreview && channel.type === 'PUBLIC')) throw new NotFoundException('Channel not found');
    const readOnly = isReadOnlyMember(access.roleCodes);
    const orgAdmin = access.roleCodes.some((role) => ORG_ADMIN.includes(role));
    return {
      channel, member,
      canRead: Boolean(member),
      canPost: Boolean(member) && !readOnly && !channel.archivedAt,
      canManage: channel.type !== 'DIRECT' && (member?.role === 'MANAGER' || (channel.type === 'PUBLIC' && orgAdmin)),
    };
  }
  private assertPost(a: { canPost: boolean; channel: { archivedAt: Date | null } }) {
    if (a.channel.archivedAt) throw new ConflictException('This channel is archived and read-only');
    if (!a.canPost) throw new ForbiddenException('You have read-only access to chat');
  }
  private async assertActiveMember(organizationId: string, membershipId: string) {
    const member = await this.prisma.membership.findFirst({ where: { id: membershipId, organizationId, status: 'ACTIVE' }, select: { id: true } });
    if (!member) throw new BadRequestException('Member must be an active member of this organization');
  }
  private async people(organizationId: string, ids: string[]) {
    const rows = ids.length ? await this.prisma.membership.findMany({ where: { organizationId, id: { in: [...new Set(ids)] } }, include: { user: { select: { email: true, displayName: true } } } }) : [];
    return new Map(rows.map((row) => [row.id, { membershipId: row.id, name: row.user.displayName || row.user.email, status: row.status }]));
  }

  /** Live-event gate, evaluated for every event on every connection: current channel membership of an ACTIVE membership in the same org. */
  async canReceive(organizationId: string, membershipId: string, event: { organizationId: string; channelId: string; targetMembershipId?: string }) {
    if (event.organizationId !== organizationId) return false;
    if (event.targetMembershipId) return event.targetMembershipId === membershipId;
    const row = await this.prisma.chatChannelMember.findFirst({ where: { channelId: event.channelId, membershipId } , select: { channelId: true } });
    if (!row) return false;
    return (await this.prisma.membership.count({ where: { id: membershipId, organizationId, status: 'ACTIVE' } })) > 0;
  }

  // ---- channels -----------------------------------------------------------
  async listChannels(access: OrganizationAccess) {
    const me = access.membership.id;
    const orgId = access.organization.id;
    const memberships = await this.prisma.chatChannelMember.findMany({ where: { membershipId: me, channel: { organizationId: orgId } }, include: { channel: { include: { members: { select: { membershipId: true } } } } } });
    const unread = await this.prisma.$queryRaw<Array<{ channelId: string; unread: bigint; mentions: bigint; latest: bigint }>>`
      SELECT m."channelId", COUNT(*) FILTER (WHERE m.seq > cm."lastReadSeq" AND m."deletedAt" IS NULL AND m."authorMembershipId" IS DISTINCT FROM ${me}::uuid AND m."kind" = 'USER') AS unread,
             COUNT(*) FILTER (WHERE m.seq > cm."lastReadSeq" AND m."deletedAt" IS NULL AND ${me} = ANY(m.mentions)) AS mentions,
             COALESCE(MAX(m.seq), 0) AS latest
      FROM "ChatMessage" m JOIN "ChatChannelMember" cm ON cm."channelId" = m."channelId" AND cm."membershipId" = ${me}::uuid
      WHERE m."organizationId" = ${orgId}::uuid GROUP BY m."channelId"`;
    const counts = new Map(unread.map((row) => [row.channelId, row]));
    const peerIds = memberships.filter((row) => row.channel.type === 'DIRECT').flatMap((row) => row.channel.members.map((member) => member.membershipId));
    const people = await this.people(orgId, peerIds);
    const data = memberships.map((row) => {
      const c = counts.get(row.channelId);
      const peer = row.channel.type === 'DIRECT' ? row.channel.members.find((member) => member.membershipId !== me)?.membershipId : undefined;
      return {
        id: row.channel.id, type: row.channel.type, name: row.channel.type === 'DIRECT' ? (peer ? people.get(peer)?.name ?? 'Unknown member' : 'Just you') : row.channel.name,
        description: row.channel.description, archivedAt: row.channel.archivedAt, role: row.role, peerMembershipId: peer ?? null,
        peerInactive: peer ? people.get(peer)?.status !== 'ACTIVE' : false,
        lastReadSeq: row.lastReadSeq.toString(), latestSeq: String(c?.latest ?? 0), unreadCount: Number(c?.unread ?? 0), mentionCount: Number(c?.mentions ?? 0),
        memberCount: row.channel.members.length,
      };
    });
    return { data };
  }

  async discover(access: OrganizationAccess) {
    const data = await this.prisma.chatChannel.findMany({ where: { organizationId: access.organization.id, type: 'PUBLIC', archivedAt: null, members: { none: { membershipId: access.membership.id } } }, include: { _count: { select: { members: true } } }, orderBy: { name: 'asc' } });
    return { data: data.map((c) => ({ id: c.id, name: c.name, description: c.description, memberCount: c._count.members })) };
  }

  async createChannel(access: OrganizationAccess, dto: CreateChannelDto) {
    if (isReadOnlyMember(access.roleCodes)) throw new ForbiddenException('You have read-only access to chat');
    const orgId = access.organization.id;
    const name = dto.name.trim().replace(/^#/, '');
    if (name.length < 2) throw new BadRequestException('Channel name is too short');
    const clash = await this.prisma.chatChannel.findFirst({ where: { organizationId: orgId, type: { not: 'DIRECT' }, name: { equals: name, mode: 'insensitive' }, archivedAt: null }, select: { id: true } });
    if (clash) throw new ConflictException('A channel with this name already exists');
    const others = [...new Set(dto.memberIds ?? [])].filter((id) => id !== access.membership.id);
    const active = await this.prisma.membership.count({ where: { organizationId: orgId, status: 'ACTIVE', id: { in: others } } });
    if (active !== others.length) throw new BadRequestException('All members must be active members of this organization');
    const channel = await this.prisma.chatChannel.create({ data: { organizationId: orgId, type: dto.type, name, description: dto.description?.trim() || null, createdByMembershipId: access.membership.id, members: { create: [{ membershipId: access.membership.id, role: 'MANAGER' }, ...others.map((membershipId) => ({ membershipId }))] } } });
    this.events.publish({ organizationId: orgId, channelId: channel.id, type: 'channel.updated' });
    return { id: channel.id };
  }

  async openDirect(access: OrganizationAccess, targetId: string) {
    if (isReadOnlyMember(access.roleCodes)) throw new ForbiddenException('You have read-only access to chat');
    const orgId = access.organization.id;
    if (targetId === access.membership.id) throw new BadRequestException('Cannot message yourself');
    await this.assertActiveMember(orgId, targetId); // org-scoped lookup => cross-organization DMs are impossible
    const key = dmKey(access.membership.id, targetId);
    const existing = await this.prisma.chatChannel.findFirst({ where: { organizationId: orgId, dmKey: key } });
    if (existing) return { id: existing.id };
    try {
      const channel = await this.prisma.chatChannel.create({ data: { organizationId: orgId, type: 'DIRECT', dmKey: key, createdByMembershipId: access.membership.id, members: { create: [{ membershipId: access.membership.id }, { membershipId: targetId }] } } });
      this.events.publish({ organizationId: orgId, channelId: channel.id, type: 'channel.updated' });
      return { id: channel.id };
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') return { id: (await this.prisma.chatChannel.findFirstOrThrow({ where: { organizationId: orgId, dmKey: key } })).id };
      throw error;
    }
  }

  async getChannel(access: OrganizationAccess, channelId: string) {
    const a = await this.channelAccess(access, channelId, { allowPublicPreview: true });
    const members = a.member ? await this.prisma.chatChannelMember.findMany({ where: { channelId } }) : [];
    const people = await this.people(access.organization.id, members.map((member) => member.membershipId));
    const names = a.channel.type === 'DIRECT' ? members.filter((m) => m.membershipId !== access.membership.id).map((m) => people.get(m.membershipId)?.name).join(', ') : a.channel.name;
    return {
      id: a.channel.id, type: a.channel.type, name: names || a.channel.name, description: a.channel.description, archivedAt: a.channel.archivedAt,
      permissions: { canRead: a.canRead, canPost: a.canPost, canManage: a.canManage }, joined: Boolean(a.member),
      members: members.map((member) => ({ ...people.get(member.membershipId), role: member.role })),
    };
  }

  async updateChannel(access: OrganizationAccess, channelId: string, dto: UpdateChannelDto) {
    const a = await this.channelAccess(access, channelId, { allowPublicPreview: true });
    if (!a.canManage) throw new ForbiddenException('Channel manager permission required');
    await this.prisma.chatChannel.update({ where: { id: channelId }, data: { ...(dto.name ? { name: dto.name.trim() } : {}), ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}), ...(dto.archived !== undefined ? { archivedAt: dto.archived ? new Date() : null } : {}) } });
    this.events.publish({ organizationId: access.organization.id, channelId, type: 'channel.updated' });
    return this.getChannel(access, channelId);
  }

  async join(access: OrganizationAccess, channelId: string) {
    const channel = await this.prisma.chatChannel.findFirst({ where: { id: channelId, organizationId: access.organization.id, type: 'PUBLIC', archivedAt: null } });
    if (!channel) throw new NotFoundException('Channel not found');
    await this.prisma.chatChannelMember.upsert({ where: { channelId_membershipId: { channelId, membershipId: access.membership.id } }, create: { channelId, membershipId: access.membership.id }, update: {} });
    this.events.publish({ organizationId: access.organization.id, channelId, type: 'channel.updated' });
    return this.getChannel(access, channelId);
  }

  async addMember(access: OrganizationAccess, channelId: string, dto: ChannelMemberDto) {
    const a = await this.channelAccess(access, channelId, { allowPublicPreview: true });
    if (!a.canManage) throw new ForbiddenException('Channel manager permission required');
    await this.assertActiveMember(access.organization.id, dto.membershipId);
    await this.prisma.chatChannelMember.upsert({ where: { channelId_membershipId: { channelId, membershipId: dto.membershipId } }, create: { channelId, membershipId: dto.membershipId, role: dto.role ?? 'MEMBER' }, update: dto.role ? { role: dto.role } : {} });
    this.events.publish({ organizationId: access.organization.id, channelId, type: 'channel.updated' });
    return this.getChannel(access, channelId);
  }

  async removeMember(access: OrganizationAccess, channelId: string, membershipId: string) {
    const a = await this.channelAccess(access, channelId, { allowPublicPreview: true });
    if (a.channel.type === 'DIRECT') throw new BadRequestException('Direct messages cannot be left');
    if (membershipId !== access.membership.id && !a.canManage) throw new ForbiddenException('Channel manager permission required');
    const members = await this.prisma.chatChannelMember.findMany({ where: { channelId } });
    const target = members.find((member) => member.membershipId === membershipId);
    if (!target) throw new NotFoundException('Member not found');
    if (target.role === 'MANAGER' && members.filter((member) => member.role === 'MANAGER').length === 1 && members.length > 1) throw new ConflictException('Promote another manager before removing the last one');
    await this.prisma.chatChannelMember.delete({ where: { channelId_membershipId: { channelId, membershipId } } });
    this.events.publish({ organizationId: access.organization.id, channelId, type: 'channel.removed', targetMembershipId: membershipId });
    this.events.publish({ organizationId: access.organization.id, channelId, type: 'channel.updated' });
    return { ok: true };
  }

  // ---- messages -----------------------------------------------------------
  private async shape(access: OrganizationAccess, rows: any[]) {
    const orgId = access.organization.id;
    const me = access.membership.id;
    const ids = rows.map((row) => row.id);
    const people = await this.people(orgId, rows.flatMap((row) => [row.authorMembershipId, row.deletedByMembershipId, ...(row.mentions ?? [])]).filter(Boolean));
    const replyCounts = ids.length ? await this.prisma.chatMessage.groupBy({ by: ['parentId'], where: { parentId: { in: ids }, deletedAt: null }, _count: true }) : [];
    const replies = new Map(replyCounts.map((row) => [row.parentId, row._count]));
    const visible = visibleTaskWhere(me);
    const sourced = ids.length ? await this.prisma.task.findMany({ where: { organizationId: orgId, sourceMessageId: { in: ids }, AND: [visible] }, select: { id: true, title: true, status: true, ticketSeq: true, sourceMessageId: true, project: { select: { key: true } } } }) : [];
    const linkIds = [...new Set(rows.flatMap((row) => (row.deletedAt ? [] : extractTicketIds(row.body))))];
    const linked = linkIds.length ? await this.prisma.task.findMany({ where: { organizationId: orgId, id: { in: linkIds }, AND: [visible] }, select: { id: true, title: true, status: true, priority: true, ticketSeq: true, taskNumber: true, project: { select: { key: true } } } }) : [];
    const card = (task: { id: string; title: string; status: string; ticketSeq: number | null; taskNumber?: string; project: { key: string } | null }) => ({ id: task.id, title: task.title, status: task.status, key: task.project && task.ticketSeq ? `${task.project.key}-${task.ticketSeq}` : task.taskNumber ?? null });
    return rows.map((row) => ({
      id: row.id, seq: row.seq.toString(), channelId: row.channelId, parentId: row.parentId, kind: row.kind, clientId: row.clientId,
      author: row.authorMembershipId ? people.get(row.authorMembershipId) ?? { membershipId: row.authorMembershipId, name: 'Former member' } : null,
      body: row.deletedAt ? '' : row.body, meta: row.deletedAt ? null : row.meta, createdAt: row.createdAt, editedAt: row.editedAt,
      deleted: Boolean(row.deletedAt), deletedByModerator: Boolean(row.deletedAt && row.deletedByMembershipId && row.deletedByMembershipId !== row.authorMembershipId),
      mentions: (row.mentions ?? []).map((id: string) => people.get(id)).filter(Boolean), mentionsMe: (row.mentions ?? []).includes(me),
      replyCount: replies.get(row.id) ?? 0,
      attachments: row.deletedAt ? [] : (row.attachments ?? []).map((att: any) => ({ id: att.id, fileName: att.fileName, mimeType: att.mimeType, size: att.size })),
      tickets: sourced.filter((task) => task.sourceMessageId === row.id).map(card),
      // Previews are resolved per viewer; unauthorized viewers learn nothing but that a link exists.
      previews: row.deletedAt ? [] : extractTicketIds(row.body).map((id) => { const task = linked.find((candidate) => candidate.id === id); return task ? { ...card(task), restricted: false } : { id, restricted: true }; }),
    }));
  }

  async list(access: OrganizationAccess, channelId: string, query: MessagesQueryDto) {
    await this.channelAccess(access, channelId);
    const limit = query.limit ?? 50;
    const where: Prisma.ChatMessageWhereInput = { channelId, parentId: query.parentId ?? null };
    if (query.parentId) where.parentId = query.parentId;
    const seqOf = (value?: string) => { if (!value) return undefined; if (!/^\d{1,18}$/.test(value)) throw new BadRequestException('Invalid cursor'); return BigInt(value); };
    const before = seqOf(query.before); const after = seqOf(query.after);
    if (after !== undefined) {
      // Reconnect recovery: everything newer than the client's last seq, replies included.
      delete where.parentId;
      const rows = await this.prisma.chatMessage.findMany({ where: { channelId, seq: { gt: after } }, include: { attachments: true }, orderBy: { seq: 'asc' }, take: limit + 1 });
      return { data: await this.shape(access, rows.slice(0, limit)), hasMore: rows.length > limit };
    }
    const rows = await this.prisma.chatMessage.findMany({ where: { ...where, ...(before !== undefined ? { seq: { lt: before } } : {}) }, include: { attachments: true }, orderBy: { seq: query.parentId ? 'asc' : 'desc' }, take: limit + 1 });
    const page = rows.slice(0, limit);
    if (!query.parentId) page.reverse();
    return { data: await this.shape(access, page), hasMore: rows.length > limit };
  }

  async getMessage(access: OrganizationAccess, messageId: string) {
    const message = await this.prisma.chatMessage.findFirst({ where: { id: messageId, organizationId: access.organization.id }, include: { attachments: true } });
    if (!message) throw new NotFoundException('Message not found');
    await this.channelAccess(access, message.channelId);
    return { message, shaped: (await this.shape(access, [message]))[0]! };
  }

  /** Mentions are limited to people who may take part in the conversation. */
  private async validMentions(access: OrganizationAccess, channel: { id: string; type: string }, requested: string[] | undefined) {
    const ids = [...new Set(requested ?? [])];
    if (!ids.length) return [];
    let allowed = ids;
    if (channel.type !== 'PUBLIC') allowed = (await this.prisma.chatChannelMember.findMany({ where: { channelId: channel.id, membershipId: { in: ids } }, select: { membershipId: true } })).map((row) => row.membershipId);
    return (await this.prisma.membership.findMany({ where: { organizationId: access.organization.id, status: 'ACTIVE', id: { in: allowed } }, select: { id: true } })).map((row) => row.id);
  }

  async send(access: OrganizationAccess, channelId: string, dto: SendMessageDto) {
    const a = await this.channelAccess(access, channelId);
    this.assertPost(a);
    const body = dto.body.trim();
    if (!body && !dto.attachmentIds?.length) throw new BadRequestException('Message cannot be empty');
    if (body.length > MAX_MESSAGE_LENGTH) throw new BadRequestException('Message is too long');
    const me = access.membership.id;
    const duplicate = () => this.prisma.chatMessage.findFirst({ where: { channelId, authorMembershipId: me, clientId: dto.clientId }, include: { attachments: true } });
    const existing = await duplicate();
    if (existing) return (await this.shape(access, [existing]))[0]!; // idempotent retry
    limiter.check(`msg:${me}`, 30, 10_000);
    if (dto.parentId) {
      const parent = await this.prisma.chatMessage.findFirst({ where: { id: dto.parentId, channelId, parentId: null, deletedAt: null }, select: { id: true } });
      if (!parent) throw new BadRequestException('Thread parent must be a visible top-level message in this channel');
    }
    const mentions = await this.validMentions(access, a.channel, dto.mentions);
    try {
      const message = await this.prisma.$transaction(async (tx) => {
        const attachmentIds = [...new Set(dto.attachmentIds ?? [])];
        const created = await tx.chatMessage.create({ data: { organizationId: access.organization.id, channelId, parentId: dto.parentId ?? null, authorMembershipId: me, clientId: dto.clientId, body, mentions } });
        if (attachmentIds.length) {
          const claimed = await tx.chatAttachment.updateMany({ where: { id: { in: attachmentIds }, organizationId: access.organization.id, channelId, uploaderMembershipId: me, messageId: null }, data: { messageId: created.id } });
          if (claimed.count !== attachmentIds.length) throw new BadRequestException('Attachment not found or already used'); // rolls the message back
        }
        await tx.chatChannelMember.update({ where: { channelId_membershipId: { channelId, membershipId: me } }, data: { lastReadSeq: created.seq } });
        return tx.chatMessage.findUniqueOrThrow({ where: { id: created.id }, include: { attachments: true } });
      });
      this.events.publish({ organizationId: access.organization.id, channelId, type: 'message.created', messageId: message.id, seq: message.seq.toString(), parentId: message.parentId });
      return (await this.shape(access, [message]))[0]!;
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') { const raced = await duplicate(); if (raced) return (await this.shape(access, [raced]))[0]!; }
      throw error;
    }
  }

  async edit(access: OrganizationAccess, messageId: string, dto: EditMessageDto) {
    const { message } = await this.getMessage(access, messageId);
    const a = await this.channelAccess(access, message.channelId);
    this.assertPost(a);
    if (message.kind !== 'USER' || message.authorMembershipId !== access.membership.id) throw new ForbiddenException('You can only edit your own messages');
    if (message.deletedAt) throw new ConflictException('Message was deleted');
    const body = dto.body.trim();
    if (!body || body.length > MAX_MESSAGE_LENGTH) throw new BadRequestException('Message must be 1-4000 characters');
    const updated = await this.prisma.chatMessage.update({ where: { id: messageId }, data: { body, editedAt: new Date(), mentions: await this.validMentions(access, a.channel, dto.mentions) }, include: { attachments: true } });
    this.events.publish({ organizationId: access.organization.id, channelId: message.channelId, type: 'message.updated', messageId, seq: updated.seq.toString(), parentId: updated.parentId });
    return (await this.shape(access, [updated]))[0]!;
  }

  /** Authors delete their own messages. Channel managers may remove any user message (moderation); it is shown as removed by a moderator. */
  async remove(access: OrganizationAccess, messageId: string) {
    const { message } = await this.getMessage(access, messageId);
    const a = await this.channelAccess(access, message.channelId);
    const own = message.authorMembershipId === access.membership.id;
    if (!own && !(a.canManage && message.kind === 'USER')) throw new ForbiddenException('You cannot delete this message');
    if (a.channel.archivedAt) throw new ConflictException('This channel is archived and read-only');
    if (message.deletedAt) return { ok: true };
    const attachments = await this.prisma.chatAttachment.findMany({ where: { messageId } });
    await this.prisma.$transaction([
      this.prisma.chatAttachment.deleteMany({ where: { messageId } }),
      this.prisma.chatMessage.update({ where: { id: messageId }, data: { deletedAt: new Date(), deletedByMembershipId: access.membership.id, body: '', meta: Prisma.JsonNull, mentions: [] } }),
    ]);
    this.events.publish({ organizationId: access.organization.id, channelId: message.channelId, type: 'message.deleted', messageId, seq: message.seq.toString(), parentId: message.parentId });
    return { ok: true, removedAttachmentKeys: attachments.map((att) => att.storageKey) };
  }

  async markRead(access: OrganizationAccess, channelId: string, seq: string) {
    await this.channelAccess(access, channelId);
    if (!/^\d{1,18}$/.test(seq)) throw new BadRequestException('Invalid seq');
    const latest = await this.prisma.chatMessage.aggregate({ where: { channelId }, _max: { seq: true } });
    const target = BigInt(seq) > (latest._max.seq ?? 0n) ? (latest._max.seq ?? 0n) : BigInt(seq);
    await this.prisma.$executeRaw`UPDATE "ChatChannelMember" SET "lastReadSeq" = GREATEST("lastReadSeq", ${target}) WHERE "channelId" = ${channelId}::uuid AND "membershipId" = ${access.membership.id}::uuid`;
    return { ok: true };
  }
}
