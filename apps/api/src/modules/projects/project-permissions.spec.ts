import { describe, expect, it } from 'vitest';

import { canEditTicket, isReadOnlyMember, projectPermissions, ticketKey } from './project-permissions';

const as = (roleCodes: string[], id = 'm1') => ({ roleCodes, membership: { id } }) as any;
const priv = (members: Array<{ membershipId: string; role: 'MANAGER' | 'MEMBER' }> = []) => ({ visibility: 'PRIVATE' as const, members });
const open = (members: Array<{ membershipId: string; role: 'MANAGER' | 'MEMBER' }> = []) => ({ visibility: 'ORGANIZATION' as const, members });

describe('project permissions', () => {
  it('does not give an Owner/GRC Admin read access to a private project they are not in, but lets them administer it', () => {
    const perm = projectPermissions(as(['OWNER']), priv([{ membershipId: 'm2', role: 'MANAGER' }]));
    expect(perm).toMatchObject({ canRead: false, canAdminister: true, canWrite: false, canManageTickets: false });
  });
  it('lets any org member read an organization-visible project but only members (or task managers) write', () => {
    expect(projectPermissions(as(['AUDITOR']), open())).toMatchObject({ canRead: true, canWrite: false });
    expect(projectPermissions(as(['AUDITOR']), open([{ membershipId: 'm1', role: 'MEMBER' }]))).toMatchObject({ canRead: true, canWrite: true, canManageTickets: false });
    expect(projectPermissions(as(['COMPLIANCE_MANAGER']), open())).toMatchObject({ canWrite: true, canManageTickets: true });
  });
  it('keeps Viewers read-only even as project managers', () => {
    expect(isReadOnlyMember(['VIEWER'])).toBe(true);
    expect(isReadOnlyMember(['VIEWER', 'AUDITOR'])).toBe(false);
    expect(projectPermissions(as(['VIEWER']), priv([{ membershipId: 'm1', role: 'MANAGER' }]))).toMatchObject({ canRead: true, canWrite: false, canManageTickets: false, canAdminister: false });
  });
  it('limits members to their own, assigned or unassigned tickets; managers edit any', () => {
    const member = projectPermissions(as(['CONTROL_OWNER']), priv([{ membershipId: 'm1', role: 'MEMBER' }]));
    expect(canEditTicket(member, 'm1', { assigneeMembershipId: null, createdByMembershipId: 'x' })).toBe(true);
    expect(canEditTicket(member, 'm1', { assigneeMembershipId: 'm1', createdByMembershipId: 'x' })).toBe(true);
    expect(canEditTicket(member, 'm1', { assigneeMembershipId: 'm9', createdByMembershipId: 'x' })).toBe(false);
    const manager = projectPermissions(as(['CONTROL_OWNER']), priv([{ membershipId: 'm1', role: 'MANAGER' }]));
    expect(canEditTicket(manager, 'm1', { assigneeMembershipId: 'm9', createdByMembershipId: 'x' })).toBe(true);
  });
  it('builds project-scoped ticket identifiers', () => { expect(ticketKey({ key: 'RSK' }, 12)).toBe('RSK-12'); expect(ticketKey(null, 1)).toBeNull(); });
});
