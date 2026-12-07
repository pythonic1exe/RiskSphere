import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ChatActivityService } from './chat/chat-activity.service';
import { ChatEventsService } from './chat/chat-events.service';
import { ChatService } from './chat/chat.service';
import { ProjectsService } from './projects/projects.service';
import { TaskActivityService } from './tasks/task-activity.service';
import { TasksService } from './tasks/tasks.service';
import { TicketsService } from './tasks/tickets.service';

// Real-database checks (raw SQL, unique constraints, concurrency). Run with INTEGRATION_DATABASE_URL pointing at a
// scratch database that already has the schema; the tests only create their own uniquely named rows.
const url = process.env.INTEGRATION_DATABASE_URL;
const suite = url ? describe : describe.skip;

suite('collaboration against PostgreSQL', () => {
  const prisma = new PrismaClient(url ? { datasources: { db: { url } } } : {});
  const tag = `it-${Date.now()}`;
  const events = new ChatEventsService();
  const chat = new ChatService(prisma as never, events);
  const activity = new ChatActivityService(prisma as never, events);
  const projects = new ProjectsService(prisma as never);
  const tasks = new TasksService(prisma as never, new TaskActivityService(prisma as never), activity);
  const tickets = new TicketsService(prisma as never, tasks, projects, chat, activity, new TaskActivityService(prisma as never));
  const acc = (org: any, m: any, roleCodes: string[]) => ({ organization: org, membership: m, roleCodes }) as never;
  let orgA: any, orgB: any; const m: Record<string, any> = {};

  async function member(org: any, name: string) {
    const user = await prisma.user.create({ data: { email: `${tag}-${name}@example.test`, passwordHash: 'x' } });
    return prisma.membership.create({ data: { organizationId: org.id, userId: user.id } });
  }
  beforeAll(async () => {
    orgA = await prisma.organization.create({ data: { slug: `${tag}-a`, name: 'A', status: 'ACTIVE' } });
    orgB = await prisma.organization.create({ data: { slug: `${tag}-b`, name: 'B', status: 'ACTIVE' } });
    for (const n of ['admin', 'root', 'alice', 'bob', 'carol']) m[n] = await member(orgA, n);
    m.eve = await member(orgB, 'eve');
  });
  afterAll(async () => {
    await prisma.$executeRaw`DELETE FROM "ChatMessage" WHERE "organizationId" IN (${orgA.id}::uuid, ${orgB.id}::uuid)`;
    await prisma.task.deleteMany({ where: { organizationId: { in: [orgA.id, orgB.id] } } });
    await prisma.organization.deleteMany({ where: { id: { in: [orgA.id, orgB.id] } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: tag } } });
    await prisma.$disconnect();
  });

  it('isolates organizations and private channels, and blocks cross-org direct messages', async () => {
    const { id } = await chat.createChannel(acc(orgA, m.alice, ['AUDITOR']), { type: 'PRIVATE', name: `${tag}-secret`, memberIds: [m.bob.id] });
    await expect(chat.list(acc(orgA, m.carol, ['AUDITOR']), id, {} as never)).rejects.toThrow('Channel not found');
    await expect(chat.list(acc(orgB, m.eve, ['AUDITOR']), id, {} as never)).rejects.toThrow('Channel not found');
    await expect(chat.openDirect(acc(orgA, m.alice, ['AUDITOR']), m.eve.id)).rejects.toThrow('active member');
    await expect(chat.createChannel(acc(orgA, m.alice, ['AUDITOR']), { type: 'PRIVATE', name: `${tag}-x`, memberIds: [m.eve.id] })).rejects.toThrow('active members');
  });

  it('stores one message for concurrent retries of the same clientId and keeps order by seq', async () => {
    const { id } = await chat.createChannel(acc(orgA, m.alice, ['AUDITOR']), { type: 'PUBLIC', name: `${tag}-general` });
    const clientId = randomUUID();
    const results = await Promise.all(Array.from({ length: 6 }, () => chat.send(acc(orgA, m.alice, ['AUDITOR']), id, { clientId, body: 'hello' } as never)));
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(await prisma.chatMessage.count({ where: { channelId: id } })).toBe(1);
    await chat.send(acc(orgA, m.alice, ['AUDITOR']), id, { clientId: randomUUID(), body: 'second' } as never);
    const page = await chat.list(acc(orgA, m.alice, ['AUDITOR']), id, {} as never);
    expect(page.data.map((x) => x.body)).toEqual(['hello', 'second']);
    const after = await chat.list(acc(orgA, m.alice, ['AUDITOR']), id, { after: page.data[0]!.seq } as never);
    expect(after.data.map((x) => x.body)).toEqual(['second']);
  });

  it('computes unread counts and mentions with real SQL, and read position only moves forward', async () => {
    const { id } = await chat.createChannel(acc(orgA, m.alice, ['AUDITOR']), { type: 'PUBLIC', name: `${tag}-unread` });
    await chat.join(acc(orgA, m.bob, ['AUDITOR']), id);
    const a = acc(orgA, m.alice, ['AUDITOR']); const b = acc(orgA, m.bob, ['AUDITOR']);
    await chat.send(a, id, { clientId: randomUUID(), body: 'one' } as never);
    const two = await chat.send(a, id, { clientId: randomUUID(), body: 'two @bob', mentions: [m.bob.id] } as never);
    let row = (await chat.listChannels(b)).data.find((c) => c.id === id)!;
    expect([row.unreadCount, row.mentionCount]).toEqual([2, 1]);
    await chat.markRead(b, id, two.seq);
    await chat.markRead(b, id, '1');
    row = (await chat.listChannels(b)).data.find((c) => c.id === id)!;
    expect([row.unreadCount, row.lastReadSeq]).toEqual([0, two.seq]);
  });

  it('stops delivering to removed members and rejects their sends', async () => {
    const { id } = await chat.createChannel(acc(orgA, m.alice, ['AUDITOR']), { type: 'PRIVATE', name: `${tag}-priv`, memberIds: [m.bob.id] });
    const ev = { organizationId: orgA.id, channelId: id };
    expect(await chat.canReceive(orgA.id, m.bob.id, ev)).toBe(true);
    await chat.removeMember(acc(orgA, m.alice, ['AUDITOR']), id, m.bob.id);
    expect(await chat.canReceive(orgA.id, m.bob.id, ev)).toBe(false);
    await expect(chat.send(acc(orgA, m.bob, ['AUDITOR']), id, { clientId: randomUUID(), body: 'hi' } as never)).rejects.toThrow('Channel not found');
    const { id: other } = await chat.createChannel(acc(orgA, m.alice, ['AUDITOR']), { type: 'PRIVATE', name: `${tag}-susp`, memberIds: [m.bob.id] });
    await prisma.membership.update({ where: { id: m.bob.id }, data: { status: 'SUSPENDED' } });
    expect(await chat.canReceive(orgA.id, m.bob.id, { organizationId: orgA.id, channelId: other })).toBe(false);
    await prisma.membership.update({ where: { id: m.bob.id }, data: { status: 'ACTIVE' } });
  });

  it('runs project tickets: unique concurrent numbering, private visibility, transitions, and source linking', async () => {
    const admin = acc(orgA, m.admin, ['GRC_ADMIN']); const alice = acc(orgA, m.alice, ['AUDITOR']); const carol = acc(orgA, m.carol, ['AUDITOR']);
    const key = `P${String(Date.now()).slice(-4)}`;
    const project = await projects.create(admin, { name: 'Private', key, visibility: 'PRIVATE' });
    await projects.addMember(admin, project.id, { membershipId: m.alice.id, role: 'MEMBER' });
    const made = await Promise.all(Array.from({ length: 5 }, (_, i) => tickets.create(alice, project.id, { title: `Ticket ${i}`, assigneeMembershipId: m.alice.id })));
    expect(made.map((t) => t.ticketKey).sort()).toEqual([1, 2, 3, 4, 5].map((n) => `${key}-${n}`));
    await expect(tickets.list(carol, project.id, {} as never)).rejects.toThrow('Project not found');
    await expect(tasks.findOne(carol, made[0]!.id)).rejects.toThrow('Task not found');
    const root = acc(orgA, m.root, ['OWNER']);
    await expect(tasks.findOne(root, made[0]!.id)).rejects.toThrow('Task not found'); // an Owner who is not a member cannot read a private project's tickets
    await expect(tickets.list(root, project.id, {} as never)).rejects.toThrow('Project not found');
    expect((await projects.list(root)).data.find((p) => p.id === project.id)).toMatchObject({ accessible: false, description: null });
    const listed = await tasks.list(carol, { pageSize: 100 } as never);
    expect(listed.data.some((t) => t.projectId === project.id)).toBe(false);
    const t = made[0]!;
    expect((await tasks.transition(alice, t.id, { status: 'IN_PROGRESS' } as never)).status).toBe('IN_PROGRESS');
    expect((await tasks.transition(alice, t.id, { status: 'REVIEW', expectedStatus: 'IN_PROGRESS' } as never)).status).toBe('REVIEW');
    await expect(tasks.transition(alice, t.id, { status: 'REVIEW', expectedStatus: 'IN_PROGRESS' } as never)).rejects.toThrow('changed by someone else');
    expect((await tasks.transition(alice, t.id, { status: 'DONE' } as never)).status).toBe('DONE');
    await expect(tasks.transition(alice, t.id, { status: 'TODO', reason: 'again' } as never)).rejects.toThrow('Project manager');
    expect(await tasks.transition(root, made[1]!.id, { status: 'IN_PROGRESS' } as never).catch((e) => e.message)).toContain('Task not found');

    // create from a message: audience acknowledgement + back-link + per-viewer visibility
    const { id: channelId } = await chat.createChannel(alice, { type: 'PRIVATE', name: `${tag}-src`, memberIds: [m.bob.id] });
    const msg = await chat.send(alice, channelId, { clientId: randomUUID(), body: 'confidential details' } as never);
    const open = await projects.create(admin, { name: 'Open', key: `O${key.slice(1)}`, visibility: 'ORGANIZATION' });
    await projects.addMember(admin, open.id, { membershipId: m.alice.id, role: 'MEMBER' });
    const dto = { projectId: open.id, type: 'TASK', title: 'Follow up', priority: 'HIGH' } as never;
    await expect(tickets.createFromMessage(alice, msg.id, dto)).rejects.toMatchObject({ response: { code: 'AUDIENCE_ACK_REQUIRED' } });
    const created = await tickets.createFromMessage(alice, msg.id, { projectId: open.id, type: 'TASK', title: 'Follow up', priority: 'HIGH', acknowledgeAudience: true } as never);
    const row = await prisma.task.findUniqueOrThrow({ where: { id: created.id } });
    expect([row.sourceChannelId, row.sourceMessageId, row.description]).toEqual([channelId, msg.id, null]);
    expect(await tickets.source(alice, created.id)).toMatchObject({ accessible: true, channelId });
    expect(await tickets.source(carol, created.id)).toEqual({ exists: true, accessible: false });
    await expect(tickets.createFromMessage(carol, msg.id, { ...(dto as object), acknowledgeAudience: true } as never)).rejects.toThrow('Channel not found');
    const shown = await chat.list(alice, channelId, {} as never);
    expect(shown.data.find((x) => x.id === msg.id)!.tickets).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 300));
    const thread = await chat.list(alice, channelId, { parentId: msg.id } as never);
    expect(thread.data.map((x) => x.kind)).toEqual(['TICKET_CREATED']); // back-link lives in the source message's thread
    // deleting the source message keeps the ticket usable
    await chat.remove(alice, msg.id);
    expect((await tickets.source(alice, created.id)) as { messageDeleted: boolean }).toMatchObject({ messageDeleted: true });
    expect((await tasks.findOne(alice, created.id)).id).toBe(created.id);
    // a ticket preview link is restricted for someone who cannot read the private ticket
    const link = await chat.send(alice, channelId, { clientId: randomUUID(), body: `see /projects?ticket=${made[2]!.id}` } as never);
    const seenByBob = await chat.list(acc(orgA, m.bob, ['AUDITOR']), channelId, {} as never);
    expect(seenByBob.data.find((x) => x.id === link.id)!.previews).toEqual([{ id: made[2]!.id, restricted: true }]);
    expect((await chat.list(alice, channelId, {} as never)).data.find((x) => x.id === link.id)!.previews[0]).toMatchObject({ restricted: false });
  });

  it('posts throttled, title-free channel activity for a connected project', async () => {
    const admin = acc(orgA, m.admin, ['GRC_ADMIN']);
    const { id: channelId } = await chat.createChannel(admin, { type: 'PUBLIC', name: `${tag}-feed` });
    const project = await projects.create(admin, { name: 'Feed', key: `F${String(Date.now()).slice(-4)}` });
    await projects.setChat(admin, project.id, { channelId, channelActivity: true });
    for (let i = 0; i < 8; i++) await tickets.create(admin, project.id, { title: `Secret title ${i}` });
    await new Promise((r) => setTimeout(r, 800));
    const feed = await prisma.chatMessage.findMany({ where: { channelId, kind: 'TICKET_EVENT' } });
    expect(feed.length).toBeGreaterThan(0);
    expect(feed.length).toBeLessThanOrEqual(5);
    expect(feed.every((f) => !f.body.includes('Secret title'))).toBe(true);
  });
});
