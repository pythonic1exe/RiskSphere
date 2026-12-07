import { describe, expect, it, vi } from 'vitest';

import { ProjectsService } from './projects.service';

const access = (roleCodes: string[], id = 'm1') => ({ organization: { id: 'org1' }, membership: { id }, roleCodes }) as any;
function build(project: unknown) {
  const prisma: any = {
    project: { findFirst: vi.fn().mockResolvedValue(project), create: vi.fn().mockResolvedValue({ ...(project as object), members: [] }), update: vi.fn(), findMany: vi.fn().mockResolvedValue(project ? [project] : []) },
    projectMember: { delete: vi.fn(), update: vi.fn(), upsert: vi.fn() },
    membership: { findFirst: vi.fn().mockResolvedValue({ id: 'm3' }), findMany: vi.fn().mockResolvedValue([]) },
    chatChannel: { findFirst: vi.fn() },
  };
  return { prisma, service: new ProjectsService(prisma) };
}
const base = { id: 'p1', organizationId: 'org1', key: 'RSK', name: 'R', visibility: 'PRIVATE', archivedAt: null, members: [{ membershipId: 'm2', role: 'MANAGER' }] };

describe('ProjectsService', () => {
  it('scopes every lookup to the caller organization (other tenants get 404)', async () => {
    const { service, prisma } = build(null);
    await expect(service.require(access(['OWNER']), 'p1', 'read')).rejects.toThrow('Project not found');
    expect(prisma.project.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'p1', organizationId: 'org1' } }));
  });
  it('lets only Owners and GRC Admins create projects', async () => {
    await expect(build(base).service.create(access(['RISK_MANAGER']), { name: 'X', key: 'XX' })).rejects.toThrow('Only Owners');
    await expect(build(base).service.create(access(['GRC_ADMIN']), { name: 'X', key: 'XX' })).resolves.toBeTruthy();
  });
  it('makes private projects invisible to non-members but lets admins see only name and key', async () => {
    const { service } = build(base);
    await expect(service.require(access(['AUDITOR']), 'p1', 'read')).rejects.toThrow('Project not found');
    const { data } = await service.list(access(['OWNER']));
    expect(data[0]).toMatchObject({ accessible: false, description: null });
    expect((await service.list(access(['AUDITOR']))).data).toHaveLength(0);
  });
  it('requires project manager (not mere membership) to administer; admins can administer without reading', async () => {
    const member = { ...base, members: [{ membershipId: 'm1', role: 'MEMBER' }] };
    await expect(build(member).service.update(access(['AUDITOR']), 'p1', { name: 'N' })).rejects.toThrow('manager');
    await expect(build(base).service.addMember(access(['GRC_ADMIN']), 'p1', { membershipId: 'm3', role: 'MEMBER' })).resolves.toBeTruthy();
  });
  it('protects the last manager and rejects non-members as new members', async () => {
    await expect(build(base).service.removeMember(access(['OWNER']), 'p1', 'm2')).rejects.toThrow('at least one manager');
    const { service, prisma } = build(base);
    prisma.membership.findFirst.mockResolvedValue(null);
    await expect(service.addMember(access(['OWNER']), 'p1', { membershipId: 'foreign', role: 'MEMBER' })).rejects.toThrow('active member');
  });
  it('only connects non-DM channels the actor manages', async () => {
    const { service, prisma } = build({ ...base, members: [{ membershipId: 'm1', role: 'MANAGER' }] });
    prisma.chatChannel.findFirst.mockResolvedValue({ id: 'c1', members: [{ role: 'MEMBER' }] });
    await expect(service.setChat(access(['AUDITOR']), 'p1', { channelId: 'c1' })).rejects.toThrow('Channel manager');
    prisma.chatChannel.findFirst.mockResolvedValue(null);
    await expect(service.setChat(access(['AUDITOR']), 'p1', { channelId: 'c1' })).rejects.toThrow('Channel not found');
  });
});
