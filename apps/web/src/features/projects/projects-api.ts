/* global URLSearchParams */
import { apiRequest } from '@/features/auth/auth-client';
import type { Task, TaskListResponse, TaskPriority, TaskStatus, TaskType } from '@/features/tasks/task-api';

export type ProjectVisibility = 'ORGANIZATION' | 'PRIVATE';
export type ProjectRole = 'MANAGER' | 'MEMBER';
export type Project = {
  id: string; key: string; name: string; description: string | null; visibility: ProjectVisibility; archivedAt: string | null;
  accessible: boolean; chatChannelId?: string | null; channelActivity?: boolean; memberCount?: number;
  members?: Array<{ membershipId: string; role: ProjectRole; name: string }>;
  permissions: { canRead: boolean; canAdminister: boolean; canManageTickets: boolean; canWrite: boolean };
};
export type TicketComment = { id: string; body: string; createdAt: string; editedAt: string | null; author: { membershipId: string; name: string }; mine: boolean };
export type TicketLink = { id: string; type: 'RISK' | 'CONTROL' | 'AUDIT' | 'FINDING' | 'EVIDENCE'; entityId: string; label: string };
export type TicketSource = { exists: false } | { exists: true; accessible: false } | { exists: true; accessible: true; channelId: string; channelName: string | null; archived: boolean; messageId: string | null; parentId: string | null; messageDeleted: boolean };
export type TicketInput = { title: string; description?: string; type?: TaskType; priority?: TaskPriority; assigneeMembershipId?: string | null; dueDate?: string | null; labels?: string[] };
export type TicketFilters = { search?: string; status?: TaskStatus; priority?: TaskPriority; type?: TaskType; assigneeMembershipId?: string; label?: string };

const base = (org: string) => `/organizations/${org}`;
const json = (method: string, body?: unknown) => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const qs = (params: Record<string, string | number | undefined>) => { const q = new URLSearchParams(); for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v)); return q.toString(); };

export const projectsApi = {
  list: (org: string) => apiRequest<{ data: Project[] }>(`${base(org)}/projects`),
  get: (org: string, id: string) => apiRequest<Project>(`${base(org)}/projects/${id}`),
  create: (org: string, body: { name: string; key: string; description?: string; visibility: ProjectVisibility }) => apiRequest<Project>(`${base(org)}/projects`, json('POST', body)),
  update: (org: string, id: string, body: Partial<{ name: string; description: string | null; visibility: ProjectVisibility; archived: boolean }>) => apiRequest<Project>(`${base(org)}/projects/${id}`, json('PATCH', body)),
  addMember: (org: string, id: string, body: { membershipId: string; role: ProjectRole }) => apiRequest<Project>(`${base(org)}/projects/${id}/members`, json('POST', body)),
  setRole: (org: string, id: string, membershipId: string, role: ProjectRole) => apiRequest<Project>(`${base(org)}/projects/${id}/members/${membershipId}`, json('PATCH', { role })),
  removeMember: (org: string, id: string, membershipId: string) => apiRequest<Project>(`${base(org)}/projects/${id}/members/${membershipId}`, json('DELETE')),
  setChat: (org: string, id: string, body: { channelId?: string | null; channelActivity?: boolean }) => apiRequest<Project>(`${base(org)}/projects/${id}/chat`, json('PUT', body)),
  tickets: (org: string, id: string, filters: TicketFilters) => apiRequest<TaskListResponse>(`${base(org)}/projects/${id}/tickets?${qs({ ...filters, pageSize: 100, sortBy: 'updatedAt', sortOrder: 'desc' })}`),
  createTicket: (org: string, id: string, body: TicketInput) => apiRequest<Task>(`${base(org)}/projects/${id}/tickets`, json('POST', body)),
  ticket: (org: string, taskId: string) => apiRequest<Task>(`${base(org)}/tasks/${taskId}`),
  updateTicket: (org: string, taskId: string, body: Partial<TicketInput> & { expectedUpdatedAt?: string }) => apiRequest<Task>(`${base(org)}/tasks/${taskId}`, json('PATCH', body)),
  transition: (org: string, taskId: string, body: { status: TaskStatus; reason?: string; expectedStatus?: TaskStatus }) => apiRequest<Task>(`${base(org)}/tasks/${taskId}/transition`, json('POST', body)),
  moveToProject: (org: string, taskId: string, projectId: string) => apiRequest<Task>(`${base(org)}/tasks/${taskId}/move-to-project`, json('POST', { projectId })),
  comments: (org: string, taskId: string) => apiRequest<{ data: TicketComment[] }>(`${base(org)}/tasks/${taskId}/comments`),
  addComment: (org: string, taskId: string, body: string) => apiRequest<{ data: TicketComment[] }>(`${base(org)}/tasks/${taskId}/comments`, json('POST', { body })),
  deleteComment: (org: string, taskId: string, id: string) => apiRequest<{ data: TicketComment[] }>(`${base(org)}/tasks/${taskId}/comments/${id}`, json('DELETE')),
  watchers: (org: string, taskId: string) => apiRequest<{ data: Array<{ membershipId: string; name: string }>; watching: boolean }>(`${base(org)}/tasks/${taskId}/watchers`),
  setWatching: (org: string, taskId: string, watching: boolean) => apiRequest<{ data: Array<{ membershipId: string; name: string }>; watching: boolean }>(`${base(org)}/tasks/${taskId}/watch`, json(watching ? 'PUT' : 'DELETE')),
  links: (org: string, taskId: string) => apiRequest<{ data: TicketLink[] }>(`${base(org)}/tasks/${taskId}/links`),
  addLink: (org: string, taskId: string, type: TicketLink['type'], entityId: string) => apiRequest<{ data: TicketLink[] }>(`${base(org)}/tasks/${taskId}/links`, json('POST', { type, entityId })),
  removeLink: (org: string, taskId: string, id: string) => apiRequest<{ data: TicketLink[] }>(`${base(org)}/tasks/${taskId}/links/${id}`, json('DELETE')),
  source: (org: string, taskId: string) => apiRequest<TicketSource>(`${base(org)}/tasks/${taskId}/source`),
  activity: (org: string, taskId: string) => apiRequest<{ data: Array<{ id: string; type: string; fromStatus: string | null; toStatus: string | null; metadata: Record<string, unknown> | null; createdAt: string; actorMembership: { user: { email: string; displayName?: string | null } } }> }>(`${base(org)}/tasks/${taskId}/activity`),
  members: (org: string) => apiRequest<{ data: Array<{ id: string; name: string; email: string; roles: Array<{ code: string }> }> }>(`${base(org)}/members`),
};

/** Allowed next statuses, mirroring the server state machine (the server remains the authority). */
export const NEXT_STATUS: Record<TaskStatus, TaskStatus[]> = {
  TODO: ['IN_PROGRESS', 'BLOCKED', 'CANCELLED'],
  IN_PROGRESS: ['REVIEW', 'DONE', 'BLOCKED', 'CANCELLED'],
  REVIEW: ['IN_PROGRESS', 'DONE', 'BLOCKED', 'CANCELLED'],
  BLOCKED: ['IN_PROGRESS', 'CANCELLED'],
  DONE: ['TODO'],
  CANCELLED: [],
};
export const BOARD_COLUMNS: TaskStatus[] = ['TODO', 'IN_PROGRESS', 'REVIEW', 'DONE', 'CANCELLED'];
export const STATUS_NEEDS_REASON: TaskStatus[] = ['BLOCKED', 'CANCELLED', 'TODO'];
export const projectTicketLink = (taskId: string) => `${typeof window === 'undefined' ? '' : window.location.origin}/projects?ticket=${taskId}`;
