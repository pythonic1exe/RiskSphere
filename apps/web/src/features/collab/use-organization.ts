'use client';

import { useQuery } from '@tanstack/react-query';
import { getMyOrganizations } from '@/features/auth/auth-client';

/** The active, onboarded organization (same query key the Tasks screen uses). */
export function useActiveOrganization() {
  return useQuery({
    queryKey: ['organizations', 'mine'],
    queryFn: getMyOrganizations,
    staleTime: 60_000,
    select: (items) => items.find((item) => item.status === 'ACTIVE' && item.onboarding?.status === 'COMPLETED') ?? null,
  });
}

/** Mirrors the server policy: a member whose only role is Viewer is read-only. */
export const isReadOnly = (roles: Array<{ code: string }> | undefined) => Boolean(roles?.length) && roles!.every((role) => role.code === 'VIEWER');
export const isOrgAdmin = (roles: Array<{ code: string }> | undefined) => Boolean(roles?.some((role) => role.code === 'OWNER' || role.code === 'GRC_ADMIN'));
