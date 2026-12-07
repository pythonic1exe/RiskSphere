import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ProtectedRoute } from '@/features/auth/protected-route';
import { ProjectsPage } from '@/features/projects/projects-page';

export const metadata: Metadata = { title: 'Projects | RiskSphere' };
export default function Page() { return <ProtectedRoute><Suspense fallback={null}><ProjectsPage /></Suspense></ProtectedRoute>; }
