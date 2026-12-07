import { Body, Controller, Delete, Get, InternalServerErrorException, Param, ParseUUIDPipe, Patch, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { JwtAuthGuard } from '../../common/auth';
import type { AuthenticatedRequest } from '../../common/auth/auth.types';
import { OrganizationRoleGuard } from '../../common/authorization';
// DTOs must remain runtime imports so Nest's ValidationPipe and Swagger receive metadata.
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { CreateProjectDto, ProjectChatDto, ProjectMemberDto, UpdateProjectDto, UpdateProjectMemberDto } from './dto/project.dto';
// Nest uses the runtime constructor token for dependency injection.
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { ProjectsService } from './projects.service';

@ApiTags('Projects')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
@Controller('organizations/:organizationId/projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}
  private access(req: AuthenticatedRequest) { if (!req.organizationAccess) throw new InternalServerErrorException('Organization access missing'); return req.organizationAccess; }

  @Get() list(@Req() req: AuthenticatedRequest) { return this.projects.list(this.access(req)); }
  @Post() create(@Req() req: AuthenticatedRequest, @Body() dto: CreateProjectDto) { return this.projects.create(this.access(req), dto); }
  @Get(':projectId') get(@Req() req: AuthenticatedRequest, @Param('projectId', new ParseUUIDPipe()) id: string) { return this.projects.get(this.access(req), id); }
  @Patch(':projectId') update(@Req() req: AuthenticatedRequest, @Param('projectId', new ParseUUIDPipe()) id: string, @Body() dto: UpdateProjectDto) { return this.projects.update(this.access(req), id, dto); }
  @Post(':projectId/members') addMember(@Req() req: AuthenticatedRequest, @Param('projectId', new ParseUUIDPipe()) id: string, @Body() dto: ProjectMemberDto) { return this.projects.addMember(this.access(req), id, dto); }
  @Patch(':projectId/members/:membershipId') setRole(@Req() req: AuthenticatedRequest, @Param('projectId', new ParseUUIDPipe()) id: string, @Param('membershipId', new ParseUUIDPipe()) m: string, @Body() dto: UpdateProjectMemberDto) { return this.projects.removeMember(this.access(req), id, m, dto.role); }
  @Delete(':projectId/members/:membershipId') removeMember(@Req() req: AuthenticatedRequest, @Param('projectId', new ParseUUIDPipe()) id: string, @Param('membershipId', new ParseUUIDPipe()) m: string) { return this.projects.removeMember(this.access(req), id, m); }
  @Put(':projectId/chat') setChat(@Req() req: AuthenticatedRequest, @Param('projectId', new ParseUUIDPipe()) id: string, @Body() dto: ProjectChatDto) { return this.projects.setChat(this.access(req), id, dto); }
}
