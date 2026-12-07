import { describe, expect, it, vi } from 'vitest';

import { ChatService } from './chat.service';

const access = (roleCodes: string[] = ['AUDITOR'], id = 'm1') => ({ organization: { id: 'org1' }, membership: { id }, roleCodes }) as any;
const channel = (over: Record<string, unknown> = {}) => ({ id: 'c1', organizationId: 'org1', type: 'PRIVATE', archivedAt: null, name: 'x', ...over });
const message = (over: Record<string, unknown> = {}) => ({ id: 'msg1', seq: 5n, organizationId: 'org1', channelId: 'c1', parentId: null, authorMembershipId: 'm1', kind: 'USER', clientId: 'cid', body: 'hello', meta: null, mentions: [], createdAt: new Date(), editedAt: null, deletedAt: null, deletedByMembershipId: null, attachments: [], ...over });

function build(opts: { channel?: unknown; member?: unknown; existing?: unknown; msg?: unknown } = {}) {
  const prisma: any = {
    chatChannel: { findFirst: vi.fn().mockResolvedValue('channel' in opts ? opts.channel : channel()) },
    chatChannelMember: { findUnique: vi.fn().mockResolvedValue('member' in opts ? opts.member : { channelId: 'c1', membershipId: 'm1', role: 'MEMBER' }), findFirst: vi.fn(), findMany: vi.fn().mockResolvedValue([]), update: vi.fn() },
    chatMessage: { findFirst: vi.fn().mockResolvedValue('existing' in opts ? opts.existing : null), create: vi.fn().mockResolvedValue(message()), findUniqueOrThrow: vi.fn().mockResolvedValue(message()), groupBy: vi.fn().mockResolvedValue([]), update: vi.fn().mockResolvedValue(message({ deletedAt: new Date() })) },
    chatAttachment: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
    membership: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn(), count: vi.fn().mockResolvedValue(1) },
    task: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi.fn(async (arg: any) => (typeof arg === 'function' ? arg(prisma) : Promise.all(arg))),
  };
  const events = { publish: vi.fn() };
  return { prisma, events, service: new ChatService(prisma, events as any) };
}
const dto = { clientId: '3f2b1c9e-1111-4222-8333-444455556666', body: 'hello' } as any;

describe('ChatService access', () => {
  it('hides private channels from non-members and other organizations', async () => {
    const { service } = build({ member: null });
    await expect(service.send(access(), 'c1', dto)).rejects.toThrow('Channel not found');
    const other = build({ channel: null }); // org-scoped lookup finds nothing for another tenant
    await expect(other.service.list(access(), 'c1', {} as any)).rejects.toThrow('Channel not found');
  });
  it('lets a non-member preview a public channel only for metadata, never messages', async () => {
    const { service } = build({ channel: channel({ type: 'PUBLIC' }), member: null });
    await expect(service.list(access(), 'c1', {} as any)).rejects.toThrow('Channel not found');
    await expect(service.getChannel(access(), 'c1')).resolves.toMatchObject({ joined: false, permissions: { canRead: false, canPost: false } });
  });
  it('keeps Viewers read-only and archived channels read-only', async () => {
    await expect(build().service.send(access(['VIEWER']), 'c1', dto)).rejects.toThrow('read-only');
    await expect(build({ channel: channel({ archivedAt: new Date() }) }).service.send(access(), 'c1', dto)).rejects.toThrow('archived');
  });
  it('blocks direct messages to members of another organization or inactive members', async () => {
    const { service, prisma } = build();
    prisma.membership.findFirst.mockResolvedValue(null);
    await expect(service.openDirect(access(), 'foreign-membership')).rejects.toThrow('active member');
    expect(prisma.membership.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org1', status: 'ACTIVE' }) }));
  });
});

describe('ChatService live events', () => {
  it('delivers only to current members of the same organization and drops removed or suspended ones', async () => {
    const { service, prisma } = build();
    const event = { organizationId: 'org1', channelId: 'c1' };
    prisma.chatChannelMember.findFirst.mockResolvedValue({ channelId: 'c1' });
    await expect(service.canReceive('org1', 'm1', event)).resolves.toBe(true);
    await expect(service.canReceive('org2', 'm1', event)).resolves.toBe(false); // other tenant
    prisma.membership.count.mockResolvedValue(0); // suspended / removed membership
    await expect(service.canReceive('org1', 'm1', event)).resolves.toBe(false);
    prisma.chatChannelMember.findFirst.mockResolvedValue(null); // removed from channel
    prisma.membership.count.mockResolvedValue(1);
    await expect(service.canReceive('org1', 'm1', event)).resolves.toBe(false);
    await expect(service.canReceive('org1', 'm1', { ...event, targetMembershipId: 'm1' })).resolves.toBe(true);
    await expect(service.canReceive('org1', 'm2', { ...event, targetMembershipId: 'm1' })).resolves.toBe(false);
  });
});

describe('ChatService messages', () => {
  it('saves before acknowledging and publishes only after the commit', async () => {
    const { service, prisma, events } = build();
    const result = await service.send(access(), 'c1', dto);
    expect(prisma.chatMessage.create).toHaveBeenCalled();
    expect(events.publish).toHaveBeenCalledWith(expect.objectContaining({ type: 'message.created', channelId: 'c1' }));
    expect(result.seq).toBe('5');
  });
  it('returns the stored message for a retried clientId instead of creating a duplicate', async () => {
    const { service, prisma, events } = build({ existing: message() });
    const result = await service.send(access(), 'c1', dto);
    expect(result.id).toBe('msg1');
    expect(prisma.chatMessage.create).not.toHaveBeenCalled();
    expect(events.publish).not.toHaveBeenCalled();
  });
  it('recovers from a concurrent duplicate insert (unique violation)', async () => {
    const { service, prisma } = build();
    prisma.chatMessage.findFirst.mockResolvedValueOnce(null).mockResolvedValue(message());
    prisma.$transaction.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 'P2002' }));
    await expect(service.send(access(), 'c1', dto)).resolves.toMatchObject({ id: 'msg1' });
  });
  it('rejects empty and oversized messages', async () => {
    const { service } = build();
    await expect(service.send(access(), 'c1', { ...dto, body: '  ' })).rejects.toThrow('empty');
    await expect(service.send(access(), 'c1', { ...dto, body: 'x'.repeat(4001) })).rejects.toThrow('too long');
  });
  it('restores missed messages after a reconnect using the last seen seq', async () => {
    const { service, prisma } = build();
    prisma.chatMessage.findMany = vi.fn().mockResolvedValue([message({ seq: 8n }), message({ id: 'msg2', seq: 9n, parentId: 'msg1' })]);
    const result = await service.list(access(), 'c1', { after: '7' } as any);
    expect(prisma.chatMessage.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { channelId: 'c1', seq: { gt: 7n } }, orderBy: { seq: 'asc' } }));
    expect(result.data.map((row) => row.seq)).toEqual(['8', '9']);
    await expect(service.list(access(), 'c1', { after: 'abc' } as any)).rejects.toThrow('Invalid cursor');
  });
  it('lets only the author edit', async () => {
    const { service, prisma } = build();
    prisma.chatMessage.findFirst.mockResolvedValue(message({ authorMembershipId: 'm2' }));
    await expect(service.edit(access(), 'msg1', { body: 'x' })).rejects.toThrow('your own');
  });
  it('lets authors and channel managers delete, but not other members', async () => {
    const other = message({ authorMembershipId: 'm2' });
    const plain = build(); plain.prisma.chatMessage.findFirst.mockResolvedValue(other);
    await expect(plain.service.remove(access(), 'msg1')).rejects.toThrow('cannot delete');
    const manager = build({ member: { channelId: 'c1', membershipId: 'm1', role: 'MANAGER' } }); manager.prisma.chatMessage.findFirst.mockResolvedValue(other);
    await expect(manager.service.remove(access(), 'msg1')).resolves.toMatchObject({ ok: true });
    expect(manager.events.publish).toHaveBeenCalledWith(expect.objectContaining({ type: 'message.deleted' }));
    const own = build(); own.prisma.chatMessage.findFirst.mockResolvedValue(message());
    await expect(own.service.remove(access(), 'msg1')).resolves.toMatchObject({ ok: true });
  });
  it('resolves ticket previews per viewer: unauthorized viewers get a restricted stub with no details', async () => {
    const { service, prisma } = build();
    const ticket = '3f2b1c9e-1111-4222-8333-444455556666';
    prisma.chatMessage.findFirst = vi.fn();
    prisma.chatMessage.findMany = vi.fn().mockResolvedValue([message({ body: `look https://x/projects?ticket=${ticket}` })]);
    prisma.task.findMany = vi.fn().mockResolvedValue([]); // visibility filter hides the private-project ticket
    const { data } = await service.list(access(), 'c1', {} as any);
    expect(data[0]!.previews).toEqual([{ id: ticket, restricted: true }]);
    expect(prisma.task.findMany.mock.calls[1]![0].where.AND[0]).toHaveProperty('OR');
  });
});
