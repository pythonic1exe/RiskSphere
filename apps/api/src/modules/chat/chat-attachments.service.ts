import { BadRequestException, Injectable, NotFoundException, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { ConfigService } from '@nestjs/config';
import type { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

import type { OrganizationAccess } from '../../common/auth/auth.types';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { PrismaService } from '../../database/prisma.service';
import { safeEvidenceFileName } from '../evidence/evidence.utils';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { ChatService } from './chat.service';
import { ALLOWED_ATTACHMENT_MIME, MAX_ATTACHMENT_BYTES, RateLimiter } from './chat.utils';

export type UploadedChatFile = { originalname: string; mimetype: string; size: number; buffer: Buffer };
const limiter = new RateLimiter();

// Chat attachments live under their own storage root and tables; they are never Evidence records.
@Injectable()
export class ChatAttachmentsService {
  private readonly root: string;
  constructor(config: ConfigService, private readonly prisma: PrismaService, private readonly chat: ChatService) {
    this.root = resolve(config.get<string>('CHAT_STORAGE_ROOT') ?? join(process.cwd(), 'uploads', 'chat'));
  }
  private abs(key: string) {
    const path = resolve(this.root, key);
    if (!path.startsWith(this.root + sep)) throw new BadRequestException('Invalid storage key');
    return path;
  }

  async upload(access: OrganizationAccess, channelId: string, file?: UploadedChatFile) {
    const a = await this.chat.channelAccess(access, channelId);
    if (!a.canPost) throw new BadRequestException('You cannot upload to this conversation');
    if (!file?.buffer?.length) throw new BadRequestException('A file is required');
    if (file.size > MAX_ATTACHMENT_BYTES) throw new PayloadTooLargeException('Attachments are limited to 10 MB');
    if (!ALLOWED_ATTACHMENT_MIME.has(file.mimetype)) throw new UnsupportedMediaTypeException('This file type is not allowed in chat');
    limiter.check(`up:${access.membership.id}`, 10, 60_000);
    const id = randomUUID();
    const fileName = safeEvidenceFileName(file.originalname);
    const storageKey = `organizations/${access.organization.id}/${channelId}/${id}-${fileName}`;
    await mkdir(dirname(this.abs(storageKey)), { recursive: true });
    await writeFile(this.abs(storageKey), file.buffer, { flag: 'wx' });
    const row = await this.prisma.chatAttachment.create({ data: { id, organizationId: access.organization.id, channelId, uploaderMembershipId: access.membership.id, fileName, mimeType: file.mimetype, size: file.size, storageKey } });
    return { id: row.id, fileName: row.fileName, mimeType: row.mimeType, size: row.size };
  }

  /** Re-checks conversation access on every download; unsent uploads are visible to the uploader only. */
  async download(access: OrganizationAccess, channelId: string, attachmentId: string) {
    await this.chat.channelAccess(access, channelId);
    const row = await this.prisma.chatAttachment.findFirst({ where: { id: attachmentId, channelId, organizationId: access.organization.id } });
    if (!row || (!row.messageId && row.uploaderMembershipId !== access.membership.id)) throw new NotFoundException('Attachment not found');
    return { row, data: await readFile(this.abs(row.storageKey)) };
  }

  async discard(keys: string[]) { await Promise.all(keys.map((key) => unlink(this.abs(key)).catch(() => undefined))); }
}
