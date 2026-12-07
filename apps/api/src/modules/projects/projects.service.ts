import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import type { OrganizationAccess } from '../../common/auth/auth.types';
// Nest uses the runtime constructor token for dependency injection.
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import { PrismaService } from '../../database/prisma.service';
import type { CreateProjectDto, ProjectChatDto, ProjectMemberDto, UpdateProjectDto } from './dto/project.dto';
import { projectPermissions } from './project-permissions';

type Need = 'read' | 'write' | 'tickets' | 'admin';

@Injectable()
export class ProjectsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Loads a project inside the caller's organization and enforces the needed permission. Unreadable private projects 404. */
  async require(access: OrganizationAccess, projectId: string, need: Need) {
    const project = await this.prisma.project.findFirst({ where: { id: projectId, organizationId: access.organization.id }, include: { members: true } });
    if (!project) throw new NotFoundException('Project not found');
    const perm = projectPermissions(access, project);
    if (need === 'admin') {
      if (!perm.canAdminister) throw perm.canRead ? new ForbiddenException('Project manager permission required') : new NotFoundException('Project not found');
    } else if (!perm.canRead) throw new NotFoundException('Project not found');
    else if (need === 'write' && !perm.canWrite) throw new ForbiddenException('You have read-only access to this project');
    else if (need === 'tickets' && !perm.canManageTickets) throw new ForbiddenException('Project manager permission required');
    return { project, perm };
  }

  private async activeMembership(organizationId: string, membershipId: string) {
    const member = await this.prisma.membership.findFirst({ where: { id: membershipId, organizationId, status: 'ACTIVE' }, select: { id: true } });
    if (!member) throw new BadRequestException('membershipId must be an active member of this organization');
  }

  private shape(project: any, access: OrganizationAccess, names?: Map<string, string>) {
    const perm = projectPermissions(access, project);
    const base = { id: project.id, key: project.key, name: project.name, visibility: project.visibility, archivedAt: project.archivedAt, permissions: perm };
    if (!perm.canRead) return { ...base, description: null, accessible: false }; // admins see that a private project exists, nothing more
    return {
      ...base, description: project.description, accessible: true, chatChannelId: project.chatChannelId, channelActivity: project.channelActivity, createdAt: project.createdAt,
      memberCount: project.members.length,
      members: project.members.map((member: any) => ({ membershipId: member.membershipId, role: member.role, name: names?.get(member.membershipId) ?? member.membershipId })),
    };
  }

  private async names(organizationId: string, ids: string[]) {
    const rows = await this.prisma.membership.findMany({ where: { organizationId, id: { in: ids } }, include: { user: { select: { email: true } } } });
    return new Map(rows.map((row) => [row.id, row.user.email]));
  }

  async list(access: OrganizationAccess) {
    const projects = await this.prisma.project.findMany({ where: { organizationId: access.organization.id }, include: { members: true }, orderBy: { name: 'asc' } });
    const visible = projects.filter((project) => projectPermissions(access, project).canRead || access.roleCodes.some((role) => role === 'OWNER' || role === 'GRC_ADMIN'));
    const names = await this.names(access.organization.id, visible.flatMap((project) => project.members.map((member) => member.membershipId)));
    return { data: visible.map((project) => this.shape(project, access, names)) };
  }

  async get(access: OrganizationAccess, projectId: string) {
    const project = await this.prisma.project.findFirst({ where: { id: projectId, organizationId: access.organization.id }, include: { members: true } });
    if (!project) throw new NotFoundException('Project not found');
    const perm = projectPermissions(access, project);
    if (!perm.canRead && !perm.canAdminister) throw new NotFoundException('Project not found');
    return this.shape(project, access, await this.names(access.organization.id, project.members.map((member) => member.membershipId)));
  }

  async create(access: OrganizationAccess, dto: CreateProjectDto) {
    if (!access.roleCodes.some((role) => role === 'OWNER' || role === 'GRC_ADMIN')) throw new ForbiddenException('Only Owners and GRC Admins can create projects');
    const organizationId = access.organization.id;
    try {
      const project = await this.prisma.project.create({
        data: { organizationId, key: dto.key, name: dto.name.trim(), description: dto.description?.trim() || null, visibility: dto.visibility ?? 'ORGANIZATION', createdByMembershipId: access.membership.id, members: { create: { membershipId: access.membership.id, role: 'MANAGER' } } },
        include: { members: true },
      });
      return this.shape(project, access);
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw new ConflictException(`Project identifier ${dto.key} is already used`);
      throw error;
    }
  }

  async update(access: OrganizationAccess, projectId: string, dto: UpdateProjectDto) {
    await this.require(access, projectId, 'admin');
    const project = await this.prisma.project.update({
      where: { id: projectId },
      data: { ...(dto.name !== undefined ? { name: dto.name.trim() } : {}), ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}), ...(dto.visibility ? { visibility: dto.visibility } : {}), ...(dto.archived !== undefined ? { archivedAt: dto.archived ? new Date() : null } : {}) },
      include: { members: true },
    });
    return this.shape(project, access, await this.names(access.organization.id, project.members.map((member) => member.membershipId)));
  }

  async addMember(access: OrganizationAccess, projectId: string, dto: ProjectMemberDto) {
    await this.require(access, projectId, 'admin');
    await this.activeMembership(access.organization.id, dto.membershipId);
    await this.prisma.projectMember.upsert({ where: { projectId_membershipId: { projectId, membershipId: dto.membershipId } }, create: { projectId, ...dto }, update: { role: dto.role } });
    return this.get(access, projectId);
  }

  async removeMember(access: OrganizationAccess, projectId: string, membershipId: string, role?: 'MANAGER' | 'MEMBER') {
    const { project } = await this.require(access, projectId, 'admin');
    const target = project.members.find((member) => member.membershipId === membershipId);
    if (!target) throw new NotFoundException('Project member not found');
    const managers = project.members.filter((member) => member.role === 'MANAGER');
    if (target.role === 'MANAGER' && managers.length === 1 && role !== 'MANAGER') throw new ConflictException('A project needs at least one manager');
    if (role) await this.prisma.projectMember.update({ where: { projectId_membershipId: { projectId, membershipId } }, data: { role } });
    else await this.prisma.projectMember.delete({ where: { projectId_membershipId: { projectId, membershipId } } });
    return this.get(access, projectId);
  }

  /** Connects a project to a chat channel. Needs project admin rights AND channel manager (or org admin) rights. */
  async setChat(access: OrganizationAccess, projectId: string, dto: ProjectChatDto) {
    await this.require(access, projectId, 'admin');
    const data: { chatChannelId?: string | null; channelActivity?: boolean } = {};
    if (dto.channelId !== undefined) {
      if (dto.channelId) {
        const channel = await this.prisma.chatChannel.findFirst({ where: { id: dto.channelId, organizationId: access.organization.id, archivedAt: null, type: { not: 'DIRECT' } }, include: { members: { where: { membershipId: access.membership.id } } } });
        if (!channel) throw new NotFoundException('Channel not found');
        const channelManager = channel.members[0]?.role === 'MANAGER' || access.roleCodes.some((role) => role === 'OWNER' || role === 'GRC_ADMIN');
        if (!channelManager) throw new ForbiddenException('Channel manager permission required');
      }
      data.chatChannelId = dto.channelId;
      if (!dto.channelId) data.channelActivity = false;
    }
    if (dto.channelActivity !== undefined && dto.channelId !== null) data.channelActivity = dto.channelActivity;
    await this.prisma.project.update({ where: { id: projectId }, data });
    return this.get(access, projectId);
  }
}
