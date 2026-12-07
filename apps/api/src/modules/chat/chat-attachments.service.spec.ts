import { Buffer } from 'node:buffer';
import { describe, expect, it, vi } from 'vitest';

import { ChatAttachmentsService } from './chat-attachments.service';

const access = (id = 'm1') => ({ organization: { id: 'org1' }, membership: { id } }) as any;
function build(canPost = true) {
  const prisma: any = { chatAttachment: { findFirst: vi.fn(), create: vi.fn() } };
  const chat: any = { channelAccess: vi.fn().mockResolvedValue({ canPost }) };
  const config: any = { get: () => '/tmp/risksphere-chat-test' };
  return { prisma, chat, service: new ChatAttachmentsService(config, prisma, chat) };
}
const file = (over: Record<string, unknown> = {}) => ({ originalname: 'a.pdf', mimetype: 'application/pdf', size: 10, buffer: Buffer.from('x'.repeat(10)), ...over }) as any;

describe('chat attachments', () => {
  it('rejects disallowed types (html/svg), oversized and empty files, and read-only users', async () => {
    const { service } = build();
    await expect(service.upload(access(), 'c1', file({ mimetype: 'text/html' }))).rejects.toThrow('not allowed');
    await expect(service.upload(access(), 'c1', file({ mimetype: 'image/svg+xml' }))).rejects.toThrow('not allowed');
    await expect(service.upload(access(), 'c1', file({ size: 11 * 1024 * 1024 }))).rejects.toThrow('10 MB');
    await expect(service.upload(access(), 'c1', undefined)).rejects.toThrow('required');
    await expect(build(false).service.upload(access(), 'c1', file())).rejects.toThrow('cannot upload');
  });
  it('checks conversation access on download and keeps unsent uploads private to the uploader', async () => {
    const { service, prisma, chat } = build();
    chat.channelAccess.mockRejectedValueOnce(new Error('Channel not found'));
    await expect(service.download(access(), 'c1', 'a1')).rejects.toThrow('Channel not found');
    prisma.chatAttachment.findFirst.mockResolvedValue({ id: 'a1', messageId: null, uploaderMembershipId: 'm2', storageKey: 'x' });
    await expect(service.download(access('m1'), 'c1', 'a1')).rejects.toThrow('Attachment not found');
    expect(prisma.chatAttachment.findFirst).toHaveBeenCalledWith({ where: { id: 'a1', channelId: 'c1', organizationId: 'org1' } });
  });
  it('refuses path traversal in storage keys', async () => {
    const { service, prisma } = build();
    prisma.chatAttachment.findFirst.mockResolvedValue({ id: 'a1', messageId: 'm', uploaderMembershipId: 'm1', storageKey: '../../etc/passwd' });
    await expect(service.download(access(), 'c1', 'a1')).rejects.toThrow('Invalid storage key');
  });
});
