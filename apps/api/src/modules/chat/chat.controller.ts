import { Body, Controller, Delete, Get, InternalServerErrorException, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { ConfigService } from '@nestjs/config';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { clearInterval, setInterval } from 'node:timers';

import { JwtAuthGuard, verifyJwt } from '../../common/auth';
import type { AuthenticatedRequest } from '../../common/auth/auth.types';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { OrganizationAuthorizationService, OrganizationRoleGuard } from '../../common/authorization';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { PrismaService } from '../../database/prisma.service';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { ChatAttachmentsService, type UploadedChatFile } from './chat-attachments.service';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { ChatEventsService } from './chat-events.service';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { ChatService } from './chat.service';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { ChannelMemberDto, CreateChannelDto, EditMessageDto, MarkReadDto, MessagesQueryDto, OpenDirectDto, SendMessageDto, UpdateChannelDto } from './dto/chat.dto';
import { INLINE_MIME, MAX_ATTACHMENT_BYTES } from './chat.utils';

const uuid = () => new ParseUUIDPipe();

@ApiTags('Chat')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
@Controller('organizations/:organizationId/chat')
export class ChatController {
  constructor(
    private readonly chat: ChatService, private readonly attachments: ChatAttachmentsService, private readonly events: ChatEventsService,
    private readonly prisma: PrismaService, private readonly authz: OrganizationAuthorizationService, private readonly config: ConfigService,
  ) {}
  private access(req: AuthenticatedRequest) { if (!req.organizationAccess) throw new InternalServerErrorException('Organization access missing'); return req.organizationAccess; }

  /** Live updates over Server-Sent Events (works through the existing HTTP server; no extra dependency). Authenticated by the bearer token at connect time. */
  @Get('stream')
  stream(@Req() req: AuthenticatedRequest, @Res() res: Response, @Param('organizationId') organizationId: string) {
    const access = this.access(req);
    const me = access.membership.id;
    const header = req.headers.authorization;
    const token = typeof header === 'string' ? header.slice(7) : '';
    const expiresAtMs = verifyJwt(token, this.config.get<string>('app.jwtAccessSecret') ?? '').exp * 1000;
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    res.write('retry: 3000\n\nevent: ready\ndata: {}\n\n');
    let closed = false;
    const close = (reason: string) => { if (closed) return; closed = true; res.write(`event: close\ndata: ${JSON.stringify({ reason })}\n\n`); res.end(); cleanup(); };
    const unsubscribe = this.events.subscribe((event) => {
      if (closed) return;
      void (async () => {
        // Every delivery re-checks channel membership, so removed members stop receiving immediately.
        const ok = await this.chat.canReceive(organizationId, me, event);
        if (ok && !closed) res.write(`data: ${JSON.stringify({ type: event.type, channelId: event.channelId, messageId: event.messageId, seq: event.seq, parentId: event.parentId })}\n\n`);
      })().catch(() => undefined);
    });
    const timer = setInterval(() => {
      void (async () => {
        if (Date.now() >= expiresAtMs) return close('token_expired');
        try {
          await this.authz.getAccess(req.authUser!.userId, organizationId);
          const session = await this.prisma.session.findUnique({ where: { id: req.authUser!.sessionId }, select: { status: true, expiresAt: true } });
          if (!session || session.status !== 'ACTIVE' || session.expiresAt.getTime() <= Date.now()) return close('session_ended');
          res.write(': ping\n\n');
        } catch { close('access_revoked'); }
      })();
    }, 20_000);
    const untrack = this.events.trackStream(() => close('server_restarting'));
    const cleanup = () => { clearInterval(timer); unsubscribe(); untrack(); };
    res.on('close', () => { closed = true; cleanup(); });
  }

  @Get('channels') channels(@Req() req: AuthenticatedRequest) { return this.chat.listChannels(this.access(req)); }
  @Get('channels/discover') discover(@Req() req: AuthenticatedRequest) { return this.chat.discover(this.access(req)); }
  @Post('channels') create(@Req() req: AuthenticatedRequest, @Body() dto: CreateChannelDto) { return this.chat.createChannel(this.access(req), dto); }
  @Post('direct') direct(@Req() req: AuthenticatedRequest, @Body() dto: OpenDirectDto) { return this.chat.openDirect(this.access(req), dto.membershipId); }
  @Get('channels/:channelId') channel(@Req() req: AuthenticatedRequest, @Param('channelId', uuid()) id: string) { return this.chat.getChannel(this.access(req), id); }
  @Patch('channels/:channelId') update(@Req() req: AuthenticatedRequest, @Param('channelId', uuid()) id: string, @Body() dto: UpdateChannelDto) { return this.chat.updateChannel(this.access(req), id, dto); }
  @Post('channels/:channelId/join') join(@Req() req: AuthenticatedRequest, @Param('channelId', uuid()) id: string) { return this.chat.join(this.access(req), id); }
  @Post('channels/:channelId/members') addMember(@Req() req: AuthenticatedRequest, @Param('channelId', uuid()) id: string, @Body() dto: ChannelMemberDto) { return this.chat.addMember(this.access(req), id, dto); }
  @Delete('channels/:channelId/members/:membershipId') removeMember(@Req() req: AuthenticatedRequest, @Param('channelId', uuid()) id: string, @Param('membershipId', uuid()) m: string) { return this.chat.removeMember(this.access(req), id, m); }
  @Get('channels/:channelId/messages') messages(@Req() req: AuthenticatedRequest, @Param('channelId', uuid()) id: string, @Query() query: MessagesQueryDto) { return this.chat.list(this.access(req), id, query); }
  @Post('channels/:channelId/messages') send(@Req() req: AuthenticatedRequest, @Param('channelId', uuid()) id: string, @Body() dto: SendMessageDto) { return this.chat.send(this.access(req), id, dto); }
  @Post('channels/:channelId/read') read(@Req() req: AuthenticatedRequest, @Param('channelId', uuid()) id: string, @Body() dto: MarkReadDto) { return this.chat.markRead(this.access(req), id, dto.seq); }
  @Get('messages/:messageId') message(@Req() req: AuthenticatedRequest, @Param('messageId', uuid()) id: string) { return this.chat.getMessage(this.access(req), id).then((row) => row.shaped); }
  @Patch('messages/:messageId') edit(@Req() req: AuthenticatedRequest, @Param('messageId', uuid()) id: string, @Body() dto: EditMessageDto) { return this.chat.edit(this.access(req), id, dto); }
  @Delete('messages/:messageId') async remove(@Req() req: AuthenticatedRequest, @Param('messageId', uuid()) id: string) {
    const result = await this.chat.remove(this.access(req), id);
    if ('removedAttachmentKeys' in result) await this.attachments.discard(result.removedAttachmentKeys ?? []);
    return { ok: true };
  }

  @Post('channels/:channelId/attachments')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 } }))
  upload(@Req() req: AuthenticatedRequest, @Param('channelId', uuid()) id: string, @UploadedFile() file?: UploadedChatFile) { return this.attachments.upload(this.access(req), id, file); }

  @Get('channels/:channelId/attachments/:attachmentId')
  async download(@Req() req: AuthenticatedRequest, @Param('channelId', uuid()) id: string, @Param('attachmentId', uuid()) attachmentId: string, @Res() res: Response) {
    const { row, data } = await this.attachments.download(this.access(req), id, attachmentId);
    res.set({ 'Content-Type': row.mimeType, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Content-Disposition': `${INLINE_MIME.has(row.mimeType) ? 'inline' : 'attachment'}; filename="${row.fileName}"` });
    res.send(data);
  }
}
