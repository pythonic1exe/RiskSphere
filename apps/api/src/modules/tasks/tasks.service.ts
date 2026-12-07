import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { TaskActivityType, TaskPriority, TaskSourceType, TaskStatus } from '@prisma/client';
import type { TaskType } from '@prisma/client';
import type { Prisma } from '@prisma/client';

import { ORGANIZATION_ROLE_CODES } from '../../common/auth/auth.constants';
import type { OrganizationAccess } from '../../common/auth/auth.types';
// Nest uses the runtime constructor token for dependency injection.
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { PrismaService } from '../../database/prisma.service';
import type { BlockTaskDto, CancelTaskDto, CompleteTaskDto, CreateFindingTaskDto, CreateTaskDto, CreateTicketDto, ReopenTaskDto, TaskQueryDto, TransitionTaskDto, UpdateTaskDto } from './dto';
// Nest uses the runtime constructor token for dependency injection.
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { TaskActivityService } from './task-activity.service';
import { mapFindingTaskSummary, mapTask, mapTaskSummary } from './task-presentation.utils';
import { canTransitionTask, taskNumber } from './tasks.utils';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { ChatActivityService } from '../chat/chat-activity.service';
import { canEditTicket, isReadOnlyMember, projectPermissions, ticketKey, visibleTaskWhere } from '../projects/project-permissions';

const MANAGE_ROLES = [ORGANIZATION_ROLE_CODES.OWNER, ORGANIZATION_ROLE_CODES.GRC_ADMIN, ORGANIZATION_ROLE_CODES.COMPLIANCE_MANAGER];

@Injectable()
export class TasksService {
  constructor(private readonly prisma: PrismaService, private readonly activities: TaskActivityService, @Optional() private readonly chatActivity?: ChatActivityService) {}

  private organizationId(access: OrganizationAccess) { return access.organization.id; }
  private isManager(access: OrganizationAccess) { return access.roleCodes.some((role) => MANAGE_ROLES.includes(role as (typeof MANAGE_ROLES)[number])); }
  private assertManage(access: OrganizationAccess) { if (!this.isManager(access)) throw new ForbiddenException('Not allowed to manage Tasks'); }

  private async assertMembership(organizationId: string, membershipId: string | null | undefined, field: string, tx: Prisma.TransactionClient | PrismaService = this.prisma) {
    if (!membershipId) return;
    const membership = await tx.membership.findFirst({ where: { organizationId, id: membershipId, status: 'ACTIVE' }, select: { id: true } });
    if (!membership) throw new BadRequestException(`${field} must be an active organization membership`);
  }

  private include() {
    return {
      assigneeMembership: { include: { user: { select: { id: true, email: true, displayName: true } } } },
      finding: { select: { id: true, findingNumber: true, title: true, severity: true, status: true } },
      project: { select: { id: true, key: true, name: true, visibility: true, chatChannelId: true, channelActivity: true, members: true } },
    };
  }

  /** Permission summary for one task, shared by every write path. Viewer-only members never write, even as assignee. */
  perms(access: OrganizationAccess, task: { assigneeMembershipId: string | null; createdByMembershipId: string; project?: any }) {
    const readOnly = isReadOnlyMember(access.roleCodes);
    if (task.project) {
      const perm = projectPermissions(access, task.project);
      return { canRead: perm.canRead, canEdit: !readOnly && canEditTicket(perm, access.membership.id, task), canManage: perm.canManageTickets };
    }
    const manager = this.isManager(access);
    return { canRead: true, canEdit: !readOnly && (manager || task.assigneeMembershipId === access.membership.id), canManage: manager };
  }

  async getTask(access: OrganizationAccess, taskId: string, tx: PrismaService | Prisma.TransactionClient = this.prisma) {
    const task = await tx.task.findFirst({ where: { organizationId: this.organizationId(access), id: taskId }, include: this.include() });
    if (!task || !this.perms(access, task).canRead) throw new NotFoundException('Task not found'); // unreadable private-project tickets look nonexistent
    return task;
  }

  private assertExecute(access: OrganizationAccess, task: any) {
    if (isReadOnlyMember(access.roleCodes)) throw new ForbiddenException('Viewers have read-only access');
    if (!this.perms(access, task).canEdit) throw new ForbiddenException(task.project ? 'You do not have permission to change this ticket' : 'Only the assigned Membership can execute this Task');
  }
  private assertManageTask(access: OrganizationAccess, task: any) {
    if (isReadOnlyMember(access.roleCodes) || !this.perms(access, task).canManage) throw new ForbiddenException(task.project ? 'Project manager permission required' : 'Not allowed to manage Tasks');
  }

  async list(access: OrganizationAccess, dto: TaskQueryDto) {
    const organizationId = this.organizationId(access);
    const page = dto.page ?? 1;
    const pageSize = dto.pageSize ?? dto.limit ?? 20;
    const now = new Date();
    const and: Prisma.TaskWhereInput[] = [visibleTaskWhere(access.membership.id)];
    if (dto.label) and.push({ labels: { has: dto.label } });
    if (dto.search) and.push({ OR: [{ taskNumber: { contains: dto.search, mode: 'insensitive' } }, { title: { contains: dto.search, mode: 'insensitive' } }, { description: { contains: dto.search, mode: 'insensitive' } }] });
    if (dto.dueBefore) and.push({ dueDate: { lte: new Date(dto.dueBefore) } });
    if (dto.dueAfter) and.push({ dueDate: { gte: new Date(dto.dueAfter) } });
    if (dto.overdue === true) and.push({ status: { notIn: [TaskStatus.DONE, TaskStatus.CANCELLED] }, dueDate: { lt: now } });
    if (dto.overdue === false) and.push({ OR: [{ status: { in: [TaskStatus.DONE, TaskStatus.CANCELLED] } }, { dueDate: null }, { dueDate: { gte: now } }] });
    if (dto.assignedToMe === true) and.push({ assigneeMembershipId: access.membership.id });
    const where: Prisma.TaskWhereInput = { organizationId, ...(dto.status ? { status: dto.status } : {}), ...(dto.priority ? { priority: dto.priority } : {}), ...(dto.assigneeMembershipId ? { assigneeMembershipId: dto.assigneeMembershipId } : {}), ...(dto.sourceType ? { sourceType: dto.sourceType } : {}), ...(dto.findingId ? { findingId: dto.findingId } : {}), ...(dto.projectId ? { projectId: dto.projectId } : {}), ...(dto.type ? { type: dto.type } : {}), ...(and.length ? { AND: and } : {}) };
    const [data, total] = await Promise.all([
      this.prisma.task.findMany({ where, include: this.include(), orderBy: { [dto.sortBy ?? 'updatedAt']: dto.sortOrder ?? 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.task.count({ where }),
    ]);
    return { data: data.map((task) => mapTask(task, now, this.perms(access, task))), pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
  }

  async summary(access: OrganizationAccess) {
    const tasks = await this.prisma.task.findMany({ where: { organizationId: this.organizationId(access), AND: [visibleTaskWhere(access.membership.id)] }, select: { status: true, priority: true, dueDate: true, assigneeMembershipId: true } });
    return mapTaskSummary(tasks, access.membership.id);
  }

  async findOne(access: OrganizationAccess, taskId: string) { const task = await this.getTask(access, taskId); return mapTask(task, new Date(), this.perms(access, task)); }

  async create(access: OrganizationAccess, dto: CreateTaskDto) {
    this.assertManage(access);
    return this.createRecord(access, { ...dto, sourceType: TaskSourceType.MANUAL, findingId: null });
  }

  async createForFinding(access: OrganizationAccess, findingId: string, dto: CreateFindingTaskDto) {
    this.assertManage(access);
    const finding = await this.prisma.finding.findFirst({ where: { organizationId: this.organizationId(access), id: findingId }, select: { id: true, status: true } });
    if (!finding) throw new NotFoundException('Finding not found');
    if (![ 'OPEN', 'IN_REMEDIATION' ].includes(finding.status)) throw new ConflictException('Cannot create remediation Tasks for a closed or validation-ready Finding');
    return this.createRecord(access, { ...dto, sourceType: TaskSourceType.FINDING, findingId });
  }

  /** Creates a project ticket (a Task with a project). Callers must already have checked project write access. */
  async createTicket(access: OrganizationAccess, project: { id: string; key: string }, dto: CreateTicketDto, source?: { channelId: string; messageId: string }) {
    const labels = [...new Set((dto.labels ?? []).map((label) => label.trim().toLowerCase()).filter(Boolean))].slice(0, 10);
    const task = await this.createRecord(access, { ...dto, priority: dto.priority ?? TaskPriority.MEDIUM, sourceType: source ? TaskSourceType.CHAT : TaskSourceType.MANUAL, findingId: null }, { projectId: project.id, type: dto.type ?? 'TASK', labels, ...(source ? { sourceChannelId: source.channelId, sourceMessageId: source.messageId } : {}) });
    return task;
  }

  private async createRecord(access: OrganizationAccess, dto: CreateTaskDto & { sourceType: TaskSourceType; findingId: string | null }, ticket?: { projectId: string; type: TaskType; labels: string[]; sourceChannelId?: string; sourceMessageId?: string }) {
    const organizationId = this.organizationId(access);
    await this.assertMembership(organizationId, dto.assigneeMembershipId, 'assigneeMembershipId');
    const created = await this.prisma.$transaction(async (tx) => {
      const number = await this.allocateNumber(tx, organizationId, new Date().getUTCFullYear());
      const setting = tx.organizationSetting ? await tx.organizationSetting.findUnique({ where: { organizationId }, select: { defaultTaskDueDays: true } }) : null;
      const dueDate = dto.dueDate ? new Date(dto.dueDate) : setting?.defaultTaskDueDays ? new Date(Date.now() + setting.defaultTaskDueDays * 86400000) : null;
      let ticketSeq: number | undefined;
      if (ticket) {
        const rows = await tx.$queryRaw<Array<{ seq: number }>>`UPDATE "Project" SET "nextTicketSeq" = "nextTicketSeq" + 1 WHERE "id" = ${ticket.projectId}::uuid AND "organizationId" = ${organizationId}::uuid RETURNING "nextTicketSeq" - 1 AS seq`;
        if (!rows[0]) throw new NotFoundException('Project not found');
        ticketSeq = Number(rows[0].seq);
      }
      const task = await tx.task.create({ data: { organizationId, taskNumber: number, title: dto.title.trim(), description: dto.description?.trim() || null, priority: dto.priority, sourceType: dto.sourceType, findingId: dto.findingId, assigneeMembershipId: dto.assigneeMembershipId ?? null, dueDate, createdByMembershipId: access.membership.id, updatedByMembershipId: access.membership.id, ...(ticket ? { ...ticket, ticketSeq: ticketSeq ?? null } : {}) }, include: this.include() });
      await this.activities.append(tx, { organizationId, taskId: task.id, actorMembershipId: access.membership.id, type: TaskActivityType.CREATED, toStatus: TaskStatus.TODO });
      if (ticket) {
        const watchers = new Set([access.membership.id, ...(dto.assigneeMembershipId ? [dto.assigneeMembershipId] : [])]);
        await tx.taskWatcher.createMany({ data: [...watchers].map((membershipId) => ({ taskId: task.id, membershipId })), skipDuplicates: true });
      }
      return task;
    });
    this.announce(access, created, 'created');
    return mapTask(created, new Date(), this.perms(access, created));
  }

  /** Best-effort, throttled channel activity after the database commit. Never fails the user's request. */
  private announce(access: OrganizationAccess, task: any, event: 'created' | 'assigned' | 'status', detail?: string) {
    const key = ticketKey(task.project, task.ticketSeq);
    if (!this.chatActivity || !task.project || !key) return;
    void this.chatActivity.ticketEvent({ organizationId: this.organizationId(access), project: task.project, taskId: task.id, key, event, ...(detail ? { detail } : {}), actorMembershipId: access.membership.id }).catch(() => undefined);
  }

  async update(access: OrganizationAccess, taskId: string, dto: UpdateTaskDto) {
    const organizationId = this.organizationId(access);
    const current = await this.getTask(access, taskId);
    if (isReadOnlyMember(access.roleCodes) || !this.perms(access, current).canEdit) throw new ForbiddenException(current.project ? 'You do not have permission to edit this ticket' : 'Not allowed to manage Tasks');
    if (current.status === TaskStatus.CANCELLED) throw new ConflictException('Cancelled Tasks cannot be modified');
    await this.assertMembership(organizationId, dto.assigneeMembershipId, 'assigneeMembershipId');
    if (dto.assigneeMembershipId && current.project?.visibility === 'PRIVATE' && !current.project.members.some((member: { membershipId: string }) => member.membershipId === dto.assigneeMembershipId)) throw new BadRequestException('Assignee must be a member of this private project');
    const data: Prisma.TaskUncheckedUpdateInput = { updatedByMembershipId: access.membership.id };
    if (dto.title !== undefined) data.title = dto.title.trim();
    if (dto.description !== undefined) data.description = dto.description?.trim() || null;
    if (dto.priority !== undefined) data.priority = dto.priority;
    if (dto.assigneeMembershipId !== undefined) data.assigneeMembershipId = dto.assigneeMembershipId;
    if (dto.dueDate !== undefined) data.dueDate = dto.dueDate ? new Date(dto.dueDate) : null;
    if (current.projectId) {
      if (dto.type !== undefined) data.type = dto.type;
      if (dto.labels !== undefined) data.labels = [...new Set(dto.labels.map((label) => label.trim().toLowerCase()).filter(Boolean))].slice(0, 10);
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      // Optimistic concurrency: the caller may pass the updatedAt it last saw.
      if (dto.expectedUpdatedAt && new Date(dto.expectedUpdatedAt).getTime() !== current.updatedAt.getTime()) throw new ConflictException('This ticket was changed by someone else. Reload and try again.');
      const updated = await tx.task.update({ where: { organizationId_id: { organizationId, id: taskId } }, data, include: this.include() });
      await this.activities.append(tx, { organizationId, taskId, actorMembershipId: access.membership.id, type: TaskActivityType.UPDATED });
      if (dto.assigneeMembershipId !== undefined && dto.assigneeMembershipId !== current.assigneeMembershipId) {
        await this.activities.append(tx, { organizationId, taskId, actorMembershipId: access.membership.id, type: current.assigneeMembershipId ? (dto.assigneeMembershipId ? TaskActivityType.REASSIGNED : TaskActivityType.UNASSIGNED) : TaskActivityType.ASSIGNED, metadata: { previousAssigneeMembershipId: current.assigneeMembershipId, newAssigneeMembershipId: dto.assigneeMembershipId } });
        if (dto.assigneeMembershipId && current.projectId) await tx.taskWatcher.createMany({ data: [{ taskId, membershipId: dto.assigneeMembershipId }], skipDuplicates: true });
      }
      if (dto.priority !== undefined && dto.priority !== current.priority) await this.activities.append(tx, { organizationId, taskId, actorMembershipId: access.membership.id, type: TaskActivityType.PRIORITY_CHANGED, metadata: { previousPriority: current.priority, newPriority: dto.priority } });
      if (dto.dueDate !== undefined && String(dto.dueDate ?? '') !== String(current.dueDate ?? '')) await this.activities.append(tx, { organizationId, taskId, actorMembershipId: access.membership.id, type: TaskActivityType.DUE_DATE_CHANGED });
      if (dto.type !== undefined && current.projectId && dto.type !== current.type) await this.activities.append(tx, { organizationId, taskId, actorMembershipId: access.membership.id, type: TaskActivityType.TYPE_CHANGED, metadata: { previousType: current.type, newType: dto.type } });
      if (dto.labels !== undefined && current.projectId && JSON.stringify(updated.labels) !== JSON.stringify(current.labels)) await this.activities.append(tx, { organizationId, taskId, actorMembershipId: access.membership.id, type: TaskActivityType.LABELS_CHANGED, metadata: { labels: updated.labels } });
      return updated;
    });
    if (dto.assigneeMembershipId !== undefined && dto.assigneeMembershipId !== current.assigneeMembershipId) this.announce(access, updated, 'assigned');
    return mapTask(updated, new Date(), this.perms(access, updated));
  }

  async start(access: OrganizationAccess, taskId: string) { return this.executeTransition(access, taskId, TaskStatus.IN_PROGRESS, TaskActivityType.STARTED, (task) => { if (!task.assigneeMembershipId) throw new ConflictException('Cannot start an unassigned Task'); return { startedAt: task.startedAt ?? new Date() }; }, ['TODO', 'BLOCKED']); }
  async block(access: OrganizationAccess, taskId: string, dto: BlockTaskDto) { if (!dto.reason.trim()) throw new BadRequestException('Blocked reason is required'); return this.executeTransition(access, taskId, TaskStatus.BLOCKED, TaskActivityType.BLOCKED, () => ({ blockedReason: dto.reason.trim() }), ['TODO', 'IN_PROGRESS', 'REVIEW']); }
  async unblock(access: OrganizationAccess, taskId: string) { return this.executeTransition(access, taskId, TaskStatus.IN_PROGRESS, TaskActivityType.UNBLOCKED, (task) => { if (!task.assigneeMembershipId) throw new ConflictException('Cannot unblock an unassigned Task'); return { blockedReason: null }; }, ['BLOCKED']); }
  async requestReview(access: OrganizationAccess, taskId: string) { return this.executeTransition(access, taskId, TaskStatus.REVIEW, TaskActivityType.REVIEW_REQUESTED, () => ({}), ['IN_PROGRESS']); }
  async complete(access: OrganizationAccess, taskId: string, dto: CompleteTaskDto) { return this.executeTransition(access, taskId, TaskStatus.DONE, TaskActivityType.COMPLETED, () => ({ completedAt: new Date(), completionNotes: dto.completionNotes?.trim() || null }), ['IN_PROGRESS', 'REVIEW']); }
  async reopen(access: OrganizationAccess, taskId: string, dto: ReopenTaskDto) { if (!dto.reason.trim()) throw new BadRequestException('Reopen reason is required'); return this.executeTransition(access, taskId, TaskStatus.TODO, TaskActivityType.REOPENED, () => ({ completedAt: null }), ['DONE'], { reason: dto.reason.trim() }, true); }
  async cancel(access: OrganizationAccess, taskId: string, dto: CancelTaskDto) { if (!dto.reason.trim()) throw new BadRequestException('Cancellation reason is required'); return this.executeTransition(access, taskId, TaskStatus.CANCELLED, TaskActivityType.CANCELLED, () => ({ cancelledAt: new Date(), cancellationReason: dto.reason.trim() }), ['TODO', 'IN_PROGRESS', 'REVIEW', 'BLOCKED'], { reason: dto.reason.trim() }, true); }

  /** Board/keyboard status change. Maps the requested status onto the existing lifecycle operations so every rule (assignee, reasons, manager-only reopen/cancel) still applies. */
  async transition(access: OrganizationAccess, taskId: string, dto: TransitionTaskDto) {
    const current = await this.getTask(access, taskId);
    if (dto.expectedStatus && dto.expectedStatus !== current.status) throw new ConflictException(`This ticket is now ${current.status}; it was changed by someone else.`);
    const reason = dto.reason?.trim() ?? '';
    switch (dto.status) {
      case TaskStatus.IN_PROGRESS:
        if (current.status === 'TODO') return this.start(access, taskId);
        if (current.status === 'BLOCKED') return this.unblock(access, taskId);
        if (current.status === 'REVIEW') return this.executeTransition(access, taskId, TaskStatus.IN_PROGRESS, TaskActivityType.STATUS_CHANGED, () => ({}), ['REVIEW']);
        break;
      case TaskStatus.REVIEW: return this.requestReview(access, taskId);
      case TaskStatus.DONE: return this.complete(access, taskId, { completionNotes: dto.reason ?? '' });
      case TaskStatus.BLOCKED: return this.block(access, taskId, { reason });
      case TaskStatus.CANCELLED: return this.cancel(access, taskId, { reason });
      case TaskStatus.TODO: return this.reopen(access, taskId, { reason });
    }
    throw new ConflictException(`Invalid Task lifecycle transition from ${current.status} to ${dto.status}`);
  }

  private async executeTransition(access: OrganizationAccess, taskId: string, next: TaskStatus, activityType: TaskActivityType, changes: (task: any) => Prisma.TaskUncheckedUpdateInput, allowed: string[], metadata?: Prisma.InputJsonValue, managerOnly = false) {
    const current = await this.getTask(access, taskId);
    if (managerOnly) this.assertManageTask(access, current); else this.assertExecute(access, current);
    if (!allowed.includes(current.status) || !canTransitionTask(current.status, next)) throw new ConflictException(`Invalid Task lifecycle transition from ${current.status} to ${next}`);
    const organizationId = this.organizationId(access);
    const updated = await this.prisma.$transaction(async (tx) => {
      const guarded = await tx.task.updateMany({ where: { organizationId, id: taskId, status: current.status }, data: { ...changes(current), status: next, updatedByMembershipId: access.membership.id } });
      if (guarded.count !== 1) throw new ConflictException('Task changed before the workflow operation could complete');
      const updated = await tx.task.findUniqueOrThrow({ where: { organizationId_id: { organizationId, id: taskId } }, include: this.include() });
      await this.activities.append(tx, { organizationId, taskId, actorMembershipId: access.membership.id, type: activityType, fromStatus: current.status, toStatus: next, ...(metadata ? { metadata } : {}) });
      return updated;
    });
    this.announce(access, updated, 'status', next);
    return mapTask(updated, new Date(), this.perms(access, updated));
  }

  async findingTasks(access: OrganizationAccess, findingId: string, dto: TaskQueryDto) {
    const finding = await this.prisma.finding.findFirst({ where: { organizationId: this.organizationId(access), id: findingId }, select: { id: true } });
    if (!finding) throw new NotFoundException('Finding not found');
    return this.list(access, { ...dto, findingId });
  }

  async findingTaskSummary(access: OrganizationAccess, findingId: string) {
    const finding = await this.prisma.finding.findFirst({ where: { organizationId: this.organizationId(access), id: findingId }, select: { id: true } });
    if (!finding) throw new NotFoundException('Finding not found');
    const tasks = await this.prisma.task.findMany({ where: { organizationId: this.organizationId(access), findingId }, select: { status: true } });
    return mapFindingTaskSummary(tasks);
  }

  private async allocateNumber(tx: Prisma.TransactionClient, organizationId: string, year: number) {
    const rows = await tx.$queryRaw<Array<{ allocated: number }>>`
      INSERT INTO "TaskSequence" ("organizationId", "year", "nextNumber") VALUES (${organizationId}::uuid, ${year}, 2)
      ON CONFLICT ("organizationId", "year") DO UPDATE SET "nextNumber" = "TaskSequence"."nextNumber" + 1
      RETURNING "nextNumber" - 1 AS allocated
    `;
    if (rows[0]?.allocated === undefined) throw new ConflictException('Unable to allocate Task number');
    return taskNumber(year, Number(rows[0].allocated));
  }
}
