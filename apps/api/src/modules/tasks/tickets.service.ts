import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { TaskActivityType, type TaskLinkType } from '@prisma/client';

import type { OrganizationAccess } from '../../common/auth/auth.types';
// Nest uses the runtime constructor token for dependency injection.
/* eslint-disable @typescript-eslint/consistent-type-imports */
import { PrismaService } from '../../database/prisma.service';
import { ChatActivityService } from '../chat/chat-activity.service';
import { ChatService } from '../chat/chat.service';
import type { CreateTicketFromMessageDto } from '../chat/dto/chat.dto';
import { isReadOnlyMember, projectPermissions } from '../projects/project-permissions';
import { ProjectsService } from '../projects/projects.service';
import type { CreateTicketDto, TaskQueryDto } from './dto';
import { TaskActivityService } from './task-activity.service';
import { TasksService } from './tasks.service';
/* eslint-enable @typescript-eslint/consistent-type-imports */

const LINK_LOOKUP: Record<TaskLinkType, (prisma: PrismaService, organizationId: string, ids: string[]) => Promise<Array<{ id: string; label: string }>>> = {
  RISK: async (p, organizationId, ids) => (await p.risk.findMany({ where: { organizationId, id: { in: ids } }, select: { id: true, code: true, title: true } })).map((r) => ({ id: r.id, label: `${r.code} · ${r.title}` })),
  CONTROL: async (p, organizationId, ids) => (await p.control.findMany({ where: { organizationId, id: { in: ids } }, select: { id: true, code: true, title: true } })).map((r) => ({ id: r.id, label: `${r.code} · ${r.title}` })),
  AUDIT: async (p, organizationId, ids) => (await p.audit.findMany({ where: { organizationId, id: { in: ids } }, select: { id: true, code: true, title: true } })).map((r) => ({ id: r.id, label: `${r.code} · ${r.title}` })),
  FINDING: async (p, organizationId, ids) => (await p.finding.findMany({ where: { organizationId, id: { in: ids } }, select: { id: true, findingNumber: true, title: true } })).map((r) => ({ id: r.id, label: `${r.findingNumber} · ${r.title}` })),
  EVIDENCE: async (p, organizationId, ids) => (await p.evidence.findMany({ where: { organizationId, id: { in: ids } }, select: { id: true, title: true } })).map((r) => ({ id: r.id, label: r.title })),
};

@Injectable()
export class TicketsService {
  constructor(
    private readonly prisma: PrismaService, private readonly tasks: TasksService, private readonly projects: ProjectsService,
    private readonly chat: ChatService, private readonly chatActivity: ChatActivityService, private readonly activities: TaskActivityService,
  ) {}

  // ---- project tickets ------------------------------------------------------
  async list(access: OrganizationAccess, projectId: string, dto: TaskQueryDto) {
    await this.projects.require(access, projectId, 'read');
    return this.tasks.list(access, { ...dto, projectId });
  }

  private async assertAssignable(organizationId: string, project: { visibility: string; members: Array<{ membershipId: string }> }, assigneeId?: string | null) {
    if (!assigneeId) return;
    if (project.visibility === 'PRIVATE' && !project.members.some((member) => member.membershipId === assigneeId)) throw new BadRequestException('Assignee must be a member of this private project');
    const active = await this.prisma.membership.count({ where: { id: assigneeId, organizationId, status: 'ACTIVE' } });
    if (!active) throw new BadRequestException('assigneeMembershipId must be an active organization membership');
  }

  async create(access: OrganizationAccess, projectId: string, dto: CreateTicketDto, source?: { channelId: string; messageId: string }) {
    const { project } = await this.projects.require(access, projectId, 'write');
    if (project.archivedAt) throw new ConflictException('Archived projects cannot receive new tickets');
    await this.assertAssignable(access.organization.id, project, dto.assigneeMembershipId);
    return this.tasks.createTicket(access, project, dto, source);
  }

  /** Moves an existing task into a project. Needs manage rights on the task and write access to the target project. */
  async moveToProject(access: OrganizationAccess, taskId: string, projectId: string) {
    const task = await this.tasks.getTask(access, taskId);
    if (task.projectId) throw new ConflictException('This ticket already belongs to a project');
    if (isReadOnlyMember(access.roleCodes) || !this.tasks.perms(access, task).canManage) throw new ForbiddenException('Not allowed to manage Tasks');
    const { project } = await this.projects.require(access, projectId, 'write');
    if (project.archivedAt) throw new ConflictException('Archived projects cannot receive new tickets');
    await this.assertAssignable(access.organization.id, project, task.assigneeMembershipId);
    const organizationId = access.organization.id;
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ seq: number }>>`UPDATE "Project" SET "nextTicketSeq" = "nextTicketSeq" + 1 WHERE "id" = ${projectId}::uuid AND "organizationId" = ${organizationId}::uuid RETURNING "nextTicketSeq" - 1 AS seq`;
      const guarded = await tx.task.updateMany({ where: { id: taskId, organizationId, projectId: null }, data: { projectId, ticketSeq: Number(rows[0]!.seq), updatedByMembershipId: access.membership.id } });
      if (guarded.count !== 1) throw new ConflictException('Task changed before it could be moved');
      await this.activities.append(tx, { organizationId, taskId, actorMembershipId: access.membership.id, type: TaskActivityType.MOVED, metadata: { projectId, projectKey: project.key } });
      await tx.taskWatcher.createMany({ data: [{ taskId, membershipId: access.membership.id }], skipDuplicates: true });
    });
    return this.tasks.findOne(access, taskId);
  }

  // ---- comments / watchers / links ------------------------------------------
  private async readable(access: OrganizationAccess, taskId: string) { return this.tasks.getTask(access, taskId); }
  private async participates(access: OrganizationAccess, taskId: string) {
    const task = await this.readable(access, taskId);
    if (isReadOnlyMember(access.roleCodes)) throw new ForbiddenException('Viewers have read-only access');
    if (task.project && !projectPermissions(access, task.project).canWrite) throw new ForbiddenException('Only project members can participate');
    return task;
  }
  private async names(organizationId: string, ids: string[]) {
    const rows = await this.prisma.membership.findMany({ where: { organizationId, id: { in: [...new Set(ids)] } }, include: { user: { select: { email: true, displayName: true } } } });
    return new Map(rows.map((row) => [row.id, row.user.displayName || row.user.email]));
  }

  async comments(access: OrganizationAccess, taskId: string) {
    await this.readable(access, taskId);
    const rows = await this.prisma.taskComment.findMany({ where: { organizationId: access.organization.id, taskId }, orderBy: { createdAt: 'asc' } });
    const names = await this.names(access.organization.id, rows.map((row) => row.authorMembershipId));
    return { data: rows.map((row) => ({ id: row.id, body: row.body, createdAt: row.createdAt, editedAt: row.editedAt, author: { membershipId: row.authorMembershipId, name: names.get(row.authorMembershipId) ?? 'Former member' }, mine: row.authorMembershipId === access.membership.id })) };
  }
  async addComment(access: OrganizationAccess, taskId: string, body: string) {
    await this.participates(access, taskId);
    const text = body.trim();
    if (!text) throw new BadRequestException('Comment cannot be empty');
    await this.prisma.$transaction([
      this.prisma.taskComment.create({ data: { organizationId: access.organization.id, taskId, authorMembershipId: access.membership.id, body: text } }),
      this.prisma.taskWatcher.createMany({ data: [{ taskId, membershipId: access.membership.id }], skipDuplicates: true }),
    ]);
    return this.comments(access, taskId);
  }
  async editComment(access: OrganizationAccess, taskId: string, commentId: string, body: string) {
    await this.participates(access, taskId);
    const guarded = await this.prisma.taskComment.updateMany({ where: { id: commentId, taskId, organizationId: access.organization.id, authorMembershipId: access.membership.id }, data: { body: body.trim(), editedAt: new Date() } });
    if (!guarded.count) throw new ForbiddenException('You can only edit your own comments');
    return this.comments(access, taskId);
  }
  async deleteComment(access: OrganizationAccess, taskId: string, commentId: string) {
    const task = await this.participates(access, taskId);
    const manager = Boolean(task.project) && this.tasks.perms(access, task).canManage;
    const guarded = await this.prisma.taskComment.deleteMany({ where: { id: commentId, taskId, organizationId: access.organization.id, ...(manager ? {} : { authorMembershipId: access.membership.id }) } });
    if (!guarded.count) throw new ForbiddenException('You cannot delete this comment');
    return this.comments(access, taskId);
  }

  async watchers(access: OrganizationAccess, taskId: string) {
    await this.readable(access, taskId);
    const rows = await this.prisma.taskWatcher.findMany({ where: { taskId } });
    const names = await this.names(access.organization.id, rows.map((row) => row.membershipId));
    return { data: rows.map((row) => ({ membershipId: row.membershipId, name: names.get(row.membershipId) ?? 'Member' })), watching: rows.some((row) => row.membershipId === access.membership.id) };
  }
  async setWatching(access: OrganizationAccess, taskId: string, watching: boolean) {
    await this.readable(access, taskId);
    if (watching) await this.prisma.taskWatcher.createMany({ data: [{ taskId, membershipId: access.membership.id }], skipDuplicates: true });
    else await this.prisma.taskWatcher.deleteMany({ where: { taskId, membershipId: access.membership.id } });
    return this.watchers(access, taskId);
  }

  async links(access: OrganizationAccess, taskId: string) {
    await this.readable(access, taskId);
    const organizationId = access.organization.id;
    const rows = await this.prisma.taskLink.findMany({ where: { organizationId, taskId }, orderBy: { createdAt: 'asc' } });
    const data = [];
    for (const type of new Set(rows.map((row) => row.type))) {
      const found = await LINK_LOOKUP[type](this.prisma, organizationId, rows.filter((row) => row.type === type).map((row) => row.entityId));
      for (const row of rows.filter((candidate) => candidate.type === type)) data.push({ id: row.id, type, entityId: row.entityId, label: found.find((item) => item.id === row.entityId)?.label ?? 'Unavailable' });
    }
    return { data };
  }
  async addLink(access: OrganizationAccess, taskId: string, type: TaskLinkType, entityId: string) {
    const task = await this.readable(access, taskId);
    if (!this.tasks.perms(access, task).canEdit) throw new ForbiddenException('You do not have permission to edit this ticket');
    const found = await LINK_LOOKUP[type](this.prisma, access.organization.id, [entityId]); // org-scoped: cross-tenant ids are "not found"
    if (!found.length) throw new NotFoundException('Linked record not found');
    await this.prisma.$transaction([
      this.prisma.taskLink.createMany({ data: [{ organizationId: access.organization.id, taskId, type, entityId }], skipDuplicates: true }),
      this.prisma.taskActivity.create({ data: { organizationId: access.organization.id, taskId, actorMembershipId: access.membership.id, type: TaskActivityType.LINKED, metadata: { type, label: found[0]!.label } } }),
    ]);
    return this.links(access, taskId);
  }
  async removeLink(access: OrganizationAccess, taskId: string, linkId: string) {
    const task = await this.readable(access, taskId);
    if (!this.tasks.perms(access, task).canEdit) throw new ForbiddenException('You do not have permission to edit this ticket');
    await this.prisma.taskLink.deleteMany({ where: { id: linkId, taskId, organizationId: access.organization.id } });
    return this.links(access, taskId);
  }

  // ---- chat <-> ticket --------------------------------------------------------
  /** The ticket's conversation reference, resolved for the viewer: no access => no channel details. */
  async source(access: OrganizationAccess, taskId: string) {
    const task = await this.readable(access, taskId);
    if (!task.sourceChannelId || !task.sourceMessageId) return { exists: false };
    const member = await this.prisma.chatChannelMember.findUnique({ where: { channelId_membershipId: { channelId: task.sourceChannelId, membershipId: access.membership.id } } });
    if (!member) return { exists: true, accessible: false };
    const [channel, message] = await Promise.all([
      this.prisma.chatChannel.findFirst({ where: { id: task.sourceChannelId, organizationId: access.organization.id }, select: { id: true, name: true, type: true, archivedAt: true } }),
      this.prisma.chatMessage.findFirst({ where: { id: task.sourceMessageId, organizationId: access.organization.id }, select: { id: true, parentId: true, deletedAt: true } }),
    ]);
    return { exists: true, accessible: true, channelId: task.sourceChannelId, channelName: channel?.type === 'DIRECT' ? 'Direct message' : channel?.name ?? null, archived: Boolean(channel?.archivedAt), messageId: message && !message.deletedAt ? message.id : null, parentId: message?.parentId ?? null, messageDeleted: !message || Boolean(message.deletedAt) };
  }

  async ticketAudience(access: OrganizationAccess, messageId: string, projectId: string) {
    const { message } = await this.chat.getMessage(access, messageId);
    const { project } = await this.projects.require(access, projectId, 'write');
    const channel = await this.prisma.chatChannel.findFirstOrThrow({ where: { id: message.channelId, organizationId: access.organization.id }, include: { members: true } });
    const channelIds = new Set(channel.members.map((member) => member.membershipId));
    const projectCount = project.visibility === 'PRIVATE' ? project.members.length : await this.prisma.membership.count({ where: { organizationId: access.organization.id, status: 'ACTIVE' } });
    const wider = channel.type !== 'PUBLIC' && (project.visibility === 'ORGANIZATION' || project.members.some((member) => !channelIds.has(member.membershipId)));
    return { channelType: channel.type, channelAudience: channel.members.length, project: { key: project.key, name: project.name, visibility: project.visibility, audience: projectCount }, widerThanSource: wider, requiresAcknowledgement: wider };
  }

  async createFromMessage(access: OrganizationAccess, messageId: string, dto: CreateTicketFromMessageDto) {
    const { message } = await this.chat.getMessage(access, messageId); // source-conversation access, checked on its own
    if (message.kind !== 'USER' || message.deletedAt) throw new BadRequestException('Tickets can only be created from visible user messages');
    const audience = await this.ticketAudience(access, messageId, dto.projectId); // target-project permission, checked separately
    if (audience.requiresAcknowledgement && !dto.acknowledgeAudience) throw new BadRequestException({ statusCode: 400, code: 'AUDIENCE_ACK_REQUIRED', message: `This ${audience.channelType.toLowerCase()} conversation is not visible to everyone who can see ${audience.project.key}. Confirm the audience before sharing.`, audience });
    // The server never copies the message text: only what the user typed in title/description is stored.
    const ticket = await this.create(access, dto.projectId, { title: dto.title, ...(dto.description !== undefined ? { description: dto.description } : {}), type: dto.type, priority: dto.priority, ...(dto.assigneeMembershipId !== undefined ? { assigneeMembershipId: dto.assigneeMembershipId } : {}) }, { channelId: message.channelId, messageId });
    const key = ticket.ticketKey ?? ticket.taskNumber;
    void this.chatActivity.ticketCreatedFromMessage({ organizationId: access.organization.id, channelId: message.channelId, sourceMessageId: messageId, sourceParentId: message.parentId, taskId: ticket.id, key, actorMembershipId: access.membership.id }).catch(() => undefined);
    return ticket;
  }
}
