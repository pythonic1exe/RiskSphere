import { Body, Controller, Delete, Get, InternalServerErrorException, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { JwtAuthGuard } from '../../common/auth';
import type { AuthenticatedRequest } from '../../common/auth/auth.types';
import { OrganizationRoleGuard } from '../../common/authorization';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { CreateTicketFromMessageDto } from '../chat/dto/chat.dto';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { CommentDto, CreateTicketDto, MoveToProjectDto, TaskLinkDto, TaskQueryDto, TransitionTaskDto } from './dto';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { TicketsService } from './tickets.service';
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { TasksService } from './tasks.service';

const uuid = () => new ParseUUIDPipe();

@ApiTags('Tickets')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
@Controller('organizations/:organizationId')
export class TicketsController {
  constructor(private readonly tickets: TicketsService, private readonly tasks: TasksService) {}
  private access(req: AuthenticatedRequest) { if (!req.organizationAccess) throw new InternalServerErrorException('Organization access missing'); return req.organizationAccess; }

  @Get('projects/:projectId/tickets') list(@Req() req: AuthenticatedRequest, @Param('projectId', uuid()) id: string, @Query() dto: TaskQueryDto) { return this.tickets.list(this.access(req), id, dto); }
  @Post('projects/:projectId/tickets') create(@Req() req: AuthenticatedRequest, @Param('projectId', uuid()) id: string, @Body() dto: CreateTicketDto) { return this.tickets.create(this.access(req), id, dto); }
  @Post('tasks/:taskId/move-to-project') move(@Req() req: AuthenticatedRequest, @Param('taskId', uuid()) id: string, @Body() dto: MoveToProjectDto) { return this.tickets.moveToProject(this.access(req), id, dto.projectId); }
  @Post('tasks/:taskId/transition') transition(@Req() req: AuthenticatedRequest, @Param('taskId', uuid()) id: string, @Body() dto: TransitionTaskDto) { return this.tasks.transition(this.access(req), id, dto); }
  @Post('tasks/:taskId/review') review(@Req() req: AuthenticatedRequest, @Param('taskId', uuid()) id: string) { return this.tasks.requestReview(this.access(req), id); }

  @Get('tasks/:taskId/comments') comments(@Req() req: AuthenticatedRequest, @Param('taskId', uuid()) id: string) { return this.tickets.comments(this.access(req), id); }
  @Post('tasks/:taskId/comments') addComment(@Req() req: AuthenticatedRequest, @Param('taskId', uuid()) id: string, @Body() dto: CommentDto) { return this.tickets.addComment(this.access(req), id, dto.body); }
  @Patch('tasks/:taskId/comments/:commentId') editComment(@Req() req: AuthenticatedRequest, @Param('taskId', uuid()) id: string, @Param('commentId', uuid()) c: string, @Body() dto: CommentDto) { return this.tickets.editComment(this.access(req), id, c, dto.body); }
  @Delete('tasks/:taskId/comments/:commentId') deleteComment(@Req() req: AuthenticatedRequest, @Param('taskId', uuid()) id: string, @Param('commentId', uuid()) c: string) { return this.tickets.deleteComment(this.access(req), id, c); }
  @Get('tasks/:taskId/watchers') watchers(@Req() req: AuthenticatedRequest, @Param('taskId', uuid()) id: string) { return this.tickets.watchers(this.access(req), id); }
  @Put('tasks/:taskId/watch') watch(@Req() req: AuthenticatedRequest, @Param('taskId', uuid()) id: string) { return this.tickets.setWatching(this.access(req), id, true); }
  @Delete('tasks/:taskId/watch') unwatch(@Req() req: AuthenticatedRequest, @Param('taskId', uuid()) id: string) { return this.tickets.setWatching(this.access(req), id, false); }
  @Get('tasks/:taskId/links') links(@Req() req: AuthenticatedRequest, @Param('taskId', uuid()) id: string) { return this.tickets.links(this.access(req), id); }
  @Post('tasks/:taskId/links') addLink(@Req() req: AuthenticatedRequest, @Param('taskId', uuid()) id: string, @Body() dto: TaskLinkDto) { return this.tickets.addLink(this.access(req), id, dto.type, dto.entityId); }
  @Delete('tasks/:taskId/links/:linkId') removeLink(@Req() req: AuthenticatedRequest, @Param('taskId', uuid()) id: string, @Param('linkId', uuid()) l: string) { return this.tickets.removeLink(this.access(req), id, l); }
  @Get('tasks/:taskId/source') source(@Req() req: AuthenticatedRequest, @Param('taskId', uuid()) id: string) { return this.tickets.source(this.access(req), id); }

  @Get('chat/messages/:messageId/ticket-audience') audience(@Req() req: AuthenticatedRequest, @Param('messageId', uuid()) id: string, @Query('projectId', uuid()) projectId: string) { return this.tickets.ticketAudience(this.access(req), id, projectId); }
  @Post('chat/messages/:messageId/ticket') fromMessage(@Req() req: AuthenticatedRequest, @Param('messageId', uuid()) id: string, @Body() dto: CreateTicketFromMessageDto) { return this.tickets.createFromMessage(this.access(req), id, dto); }
}
