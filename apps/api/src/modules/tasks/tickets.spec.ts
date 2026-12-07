import { describe, expect, it, vi } from 'vitest';

import { canTransitionTask } from './tasks.utils';
import { TasksService } from './tasks.service';
import { TicketsService } from './tickets.service';

const access = (roleCodes: string[], id = 'm1') => ({ organization: { id: 'org1' }, membership: { id }, roleCodes }) as any;
const project = (over: Record<string, unknown> = {}) => ({ id: 'p1', key: 'RSK', name: 'Risk', visibility: 'PRIVATE', chatChannelId: null, channelActivity: false, members: [{ membershipId: 'm1', role: 'MEMBER' }], ...over });
const task = (over: Record<string, unknown> = {}) => ({ id: 't1', organizationId: 'org1', taskNumber: 'TSK-2026-0001', title: 'T', description: null, status: 'IN_PROGRESS', priority: 'HIGH', sourceType: 'MANUAL', findingId: null, assigneeMembershipId: 'm1', createdByMembershipId: 'm1', dueDate: null, type: 'TASK', labels: [], projectId: 'p1', ticketSeq: 3, project: project(), assigneeMembership: null, finding: null, updatedAt: new Date(), ...over });
function tasksService(row: unknown, extra: Record<string, unknown> = {}) {
  const tx: any = { task: { updateMany: vi.fn().mockResolvedValue({ count: 1 }), findUniqueOrThrow: vi.fn().mockResolvedValue({ ...(row as object), status: 'REVIEW' }) }, taskWatcher: { createMany: vi.fn() } };
  const prisma: any = { task: { findFirst: vi.fn().mockResolvedValue(row) }, $transaction: vi.fn((cb: any) => cb(tx)), ...extra };
  const activities = { append: vi.fn() } as any;
  return { tx, prisma, activities, service: new TasksService(prisma, activities) };
}

describe('Ticket workflow', () => {
  it('adds a Review stage without losing blocked/cancel/reopen rules', () => {
    expect(canTransitionTask('IN_PROGRESS', 'REVIEW')).toBe(true);
    expect(canTransitionTask('REVIEW', 'DONE')).toBe(true);
    expect(canTransitionTask('REVIEW', 'IN_PROGRESS')).toBe(true);
    expect(canTransitionTask('TODO', 'REVIEW')).toBe(false);
    expect(canTransitionTask('DONE', 'TODO')).toBe(true);
    expect(canTransitionTask('CANCELLED', 'TODO')).toBe(false);
  });
  it('moves an assigned ticket to Review and records the history', async () => {
    const { service, activities, tx } = tasksService(task());
    const result = await service.transition(access(['CONTROL_OWNER']), 't1', { status: 'REVIEW' } as any);
    expect(result.status).toBe('REVIEW');
    expect(tx.task.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ status: 'IN_PROGRESS' }) }));
    expect(activities.append).toHaveBeenCalledWith(tx, expect.objectContaining({ type: 'REVIEW_REQUESTED', fromStatus: 'IN_PROGRESS', toStatus: 'REVIEW' }));
  });
  it('rejects a stale board move (expectedStatus) and illegal jumps with 409', async () => {
    const { service } = tasksService(task({ status: 'TODO' }));
    await expect(service.transition(access(['CONTROL_OWNER']), 't1', { status: 'DONE', expectedStatus: 'IN_PROGRESS' } as any)).rejects.toThrow('changed by someone else');
    await expect(service.transition(access(['CONTROL_OWNER']), 't1', { status: 'DONE' } as any)).rejects.toThrow('Invalid Task lifecycle');
  });
  it('reconciles Viewer policy: an assigned Viewer still cannot change tickets or tasks', async () => {
    await expect(tasksService(task()).service.transition(access(['VIEWER']), 't1', { status: 'REVIEW' } as any)).rejects.toThrow('read-only');
    await expect(tasksService(task({ projectId: null, project: null })).service.start(access(['VIEWER']), 't1')).rejects.toThrow('read-only');
  });
  it('hides tickets of a private project from non-members, even Owners', async () => {
    const hidden = task({ project: project({ members: [{ membershipId: 'other', role: 'MANAGER' }] }) });
    await expect(tasksService(hidden).service.findOne(access(['OWNER']), 't1')).rejects.toThrow('Task not found');
  });
  it('requires a project manager for cancel/reopen and lets plain members only touch their own tickets', async () => {
    await expect(tasksService(task()).service.cancel(access(['CONTROL_OWNER']), 't1', { reason: 'no' })).rejects.toThrow('Project manager');
    const foreign = task({ assigneeMembershipId: 'm9', createdByMembershipId: 'm9' });
    await expect(tasksService(foreign).service.transition(access(['CONTROL_OWNER']), 't1', { status: 'REVIEW' } as any)).rejects.toThrow('permission');
  });
  it('keeps legacy non-project Tasks and Finding links working', async () => {
    const legacy = task({ projectId: null, project: null, ticketSeq: null, sourceType: 'FINDING', findingId: 'f1', status: 'TODO' });
    const { service } = tasksService(legacy);
    const mapped = await service.findOne(access(['AUDITOR']), 't1');
    expect(mapped).toMatchObject({ projectId: null, ticketKey: null, type: 'TASK', source: { type: 'FINDING' } });
    await expect(tasksService(legacy).service.start(access(['AUDITOR'], 'other'), 't1')).rejects.toThrow('Only the assigned');
    await expect(tasksService(legacy).service.start(access(['AUDITOR'], 'm1'), 't1')).resolves.toBeTruthy();
  });
  it('lists only visible tasks (visibility filter is part of every list query)', async () => {
    const { service, prisma } = tasksService(task());
    prisma.task.findMany = vi.fn().mockResolvedValue([]); prisma.task.count = vi.fn().mockResolvedValue(0);
    await service.list(access(['OWNER']), {} as any);
    expect(JSON.stringify(prisma.task.findMany.mock.calls[0][0].where)).toContain('"members":{"some":{"membershipId":"m1"}}');
  });
});

function ticketsService(opts: { message?: unknown; projectRow?: unknown; channelMembers?: string[]; channelType?: string } = {}) {
  const message = opts.message ?? { id: 'msg1', channelId: 'c1', parentId: null, kind: 'USER', deletedAt: null, body: 'SECRET private text' };
  const prisma: any = {
    chatChannel: { findFirstOrThrow: vi.fn().mockResolvedValue({ id: 'c1', type: opts.channelType ?? 'PRIVATE', members: (opts.channelMembers ?? ['m1']).map((membershipId) => ({ membershipId })) }) },
    membership: { count: vi.fn().mockResolvedValue(25) },
    chatChannelMember: { findUnique: vi.fn().mockResolvedValue(null) },
    taskLink: {}, risk: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const proj = (opts.projectRow ?? project({ visibility: 'ORGANIZATION', members: [{ membershipId: 'm1', role: 'MEMBER' }] })) as any;
  const projects: any = { require: vi.fn().mockResolvedValue({ project: proj, perm: {} }) };
  const chat: any = { getMessage: vi.fn().mockResolvedValue({ message }) };
  const tasks: any = { createTicket: vi.fn().mockResolvedValue({ id: 't9', ticketKey: 'RSK-1', taskNumber: 'TSK-1' }), getTask: vi.fn().mockResolvedValue(task()), perms: vi.fn().mockReturnValue({ canEdit: true, canManage: true }) };
  const chatActivity: any = { ticketCreatedFromMessage: vi.fn().mockResolvedValue(null) };
  return { prisma, projects, chat, tasks, chatActivity, service: new TicketsService(prisma, tasks, projects, chat, chatActivity, {} as any) };
}
const create = { projectId: 'p1', type: 'TASK', title: 'Follow up', priority: 'HIGH' } as any;

describe('Ticket creation from chat', () => {
  it('requires explicit audience confirmation when sharing from a private conversation to a wider project', async () => {
    const { service, tasks } = ticketsService();
    await expect(service.createFromMessage(access(['AUDITOR']), 'msg1', create)).rejects.toMatchObject({ response: { code: 'AUDIENCE_ACK_REQUIRED' } });
    expect(tasks.createTicket).not.toHaveBeenCalled();
  });
  it('never copies message text; stores only the user-edited title/description plus source references', async () => {
    const { service, tasks, chatActivity } = ticketsService();
    await service.createFromMessage(access(['AUDITOR']), 'msg1', { ...create, description: 'my excerpt', acknowledgeAudience: true });
    const [, , dto, source] = tasks.createTicket.mock.calls[0];
    expect(JSON.stringify(dto)).not.toContain('SECRET');
    expect(dto.description).toBe('my excerpt');
    expect(source).toEqual({ channelId: 'c1', messageId: 'msg1' });
    expect(chatActivity.ticketCreatedFromMessage).toHaveBeenCalledWith(expect.objectContaining({ sourceMessageId: 'msg1', key: 'RSK-1' }));
  });
  it('needs no acknowledgement when the target audience is no wider than the source', async () => {
    const { service, tasks } = ticketsService({ projectRow: project({ members: [{ membershipId: 'm1', role: 'MEMBER' }] }), channelMembers: ['m1', 'm2'] });
    await service.createFromMessage(access(['AUDITOR']), 'msg1', create);
    expect(tasks.createTicket).toHaveBeenCalled();
  });
  it('checks the source conversation and target project separately', async () => {
    const noSource = ticketsService(); noSource.chat.getMessage.mockRejectedValue(new Error('Channel not found'));
    await expect(noSource.service.createFromMessage(access(['AUDITOR']), 'msg1', create)).rejects.toThrow('Channel not found');
    const noProject = ticketsService(); noProject.projects.require.mockRejectedValue(new Error('Project not found'));
    await expect(noProject.service.createFromMessage(access(['AUDITOR']), 'msg1', create)).rejects.toThrow('Project not found');
  });
  it('rejects deleted or automated source messages', async () => {
    await expect(ticketsService({ message: { id: 'msg1', channelId: 'c1', kind: 'USER', deletedAt: new Date() } }).service.createFromMessage(access(['AUDITOR']), 'msg1', create)).rejects.toThrow('visible user messages');
    await expect(ticketsService({ message: { id: 'msg1', channelId: 'c1', kind: 'TICKET_EVENT', deletedAt: null } }).service.createFromMessage(access(['AUDITOR']), 'msg1', create)).rejects.toThrow('visible user messages');
  });
  it('shows the source conversation only to viewers who can still access it', async () => {
    const { service, tasks } = ticketsService();
    tasks.getTask.mockResolvedValue(task({ sourceChannelId: 'c1', sourceMessageId: 'msg1' }));
    await expect(service.source(access(['AUDITOR']), 't1')).resolves.toEqual({ exists: true, accessible: false }); // not a member: no channel name leaks
    expect(await ticketsService().service.source(access(['AUDITOR']), 't1')).toEqual({ exists: false });
  });
  it('refuses to link records that are not in the caller organization', async () => {
    const { service } = ticketsService();
    await expect(service.addLink(access(['AUDITOR']), 't1', 'RISK', 'foreign-risk')).rejects.toThrow('Linked record not found');
  });
});
