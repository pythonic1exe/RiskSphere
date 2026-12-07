import { describe, expect, it, vi } from 'vitest';

import { ChatActivityService } from './chat-activity.service';

const input = { organizationId: 'org1', project: { id: 'p1', chatChannelId: 'c1', channelActivity: true }, taskId: 't1', key: 'RSK-1', event: 'created' as const, actorMembershipId: 'm1' };
function build(recent: Array<{ meta: unknown; createdAt: Date }> = [], channel: unknown = { id: 'c1' }) {
  const prisma: any = { chatChannel: { findFirst: vi.fn().mockResolvedValue(channel) }, chatMessage: { findMany: vi.fn().mockResolvedValue(recent), create: vi.fn().mockResolvedValue({ id: 'x', seq: 1n }) } };
  const events = { publish: vi.fn() };
  return { prisma, events, service: new ChatActivityService(prisma, events as any) };
}
describe('ChatActivityService', () => {
  it('posts nothing unless the project connects a channel and enables activity', async () => {
    const { service, prisma } = build();
    await service.ticketEvent({ ...input, project: { ...input.project, channelActivity: false } });
    await service.ticketEvent({ ...input, project: { ...input.project, chatChannelId: null } });
    expect(prisma.chatMessage.create).not.toHaveBeenCalled();
  });
  it('posts only the ticket key and event, never the title', async () => {
    const { service, prisma } = build();
    await service.ticketEvent(input);
    expect(prisma.chatMessage.create.mock.calls[0][0].data).toMatchObject({ kind: 'TICKET_EVENT', body: 'RSK-1 created', authorMembershipId: null });
  });
  it('throttles bursts and repeated identical events', async () => {
    const burst = build(Array.from({ length: 5 }, () => ({ meta: { taskId: 'other', event: 'status' }, createdAt: new Date() })));
    await burst.service.ticketEvent(input);
    expect(burst.prisma.chatMessage.create).not.toHaveBeenCalled();
    const repeat = build([{ meta: { taskId: 't1', event: 'created' }, createdAt: new Date() }]);
    await repeat.service.ticketEvent(input);
    expect(repeat.prisma.chatMessage.create).not.toHaveBeenCalled();
  });
  it('skips archived or missing channels', async () => {
    const { service, prisma } = build([], null);
    await service.ticketEvent(input);
    expect(prisma.chatMessage.create).not.toHaveBeenCalled();
  });
});
