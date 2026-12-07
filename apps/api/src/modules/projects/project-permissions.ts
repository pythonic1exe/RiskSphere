import type { OrganizationAccess } from '../../common/auth/auth.types';

// Collaboration policy (documented in docs/collaboration.md):
// - A member whose only role is VIEWER is read-only everywhere: no ticket writes, comments, or chat posts,
//   even when assigned a ticket.
// - OWNER / GRC_ADMIN create and administer projects (settings, membership) but do NOT get read access to a
//   PRIVATE project's tickets unless they are a project member.
// - OWNER / GRC_ADMIN / COMPLIANCE_MANAGER keep their pre-existing Task management rights on tasks that are not
//   in a private project they do not belong to.
const ADMIN = ['OWNER', 'GRC_ADMIN'];
const TASK_MANAGE = ['OWNER', 'GRC_ADMIN', 'COMPLIANCE_MANAGER'];

export type ProjectAccessInput = { visibility: 'ORGANIZATION' | 'PRIVATE'; members?: Array<{ membershipId: string; role: 'MANAGER' | 'MEMBER' }> };

export const isReadOnlyMember = (roleCodes: string[]) => roleCodes.length > 0 && roleCodes.every((role) => role === 'VIEWER');
export const isProjectAdmin = (roleCodes: string[]) => roleCodes.some((role) => ADMIN.includes(role));

export function projectPermissions(access: Pick<OrganizationAccess, 'roleCodes' | 'membership'>, project: ProjectAccessInput) {
  const roleCodes = access.roleCodes as string[];
  const mine = project.members?.find((member) => member.membershipId === access.membership.id);
  const readOnly = isReadOnlyMember(roleCodes);
  const admin = isProjectAdmin(roleCodes);
  const taskManager = roleCodes.some((role) => TASK_MANAGE.includes(role));
  const canRead = project.visibility === 'ORGANIZATION' || Boolean(mine);
  const manager = !readOnly && (mine?.role === 'MANAGER' || (canRead && taskManager));
  return {
    canRead,
    canAdminister: admin || (!readOnly && mine?.role === 'MANAGER'),
    canManageTickets: canRead && manager,
    canWrite: canRead && !readOnly && (Boolean(mine) || taskManager),
  };
}

/** Prisma where-fragment: tasks the member may see (no project, org-visible project, or project member). */
export function visibleTaskWhere(membershipId: string) {
  return { OR: [{ projectId: null }, { project: { visibility: 'ORGANIZATION' as const } }, { project: { members: { some: { membershipId } } } }] };
}

export function ticketKey(project: { key: string } | null | undefined, seq: number | null | undefined) {
  return project && seq ? `${project.key}-${seq}` : null;
}

/** Row-level ticket edit rule: managers any ticket; members their own, assigned, or unassigned tickets. */
export function canEditTicket(perm: ReturnType<typeof projectPermissions>, membershipId: string, task: { assigneeMembershipId: string | null; createdByMembershipId: string }) {
  if (perm.canManageTickets) return true;
  return perm.canWrite && (!task.assigneeMembershipId || task.assigneeMembershipId === membershipId || task.createdByMembershipId === membershipId);
}
