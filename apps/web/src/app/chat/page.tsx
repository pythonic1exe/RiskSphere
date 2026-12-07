import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ProtectedRoute } from '@/features/auth/protected-route';
import { ChatPage } from '@/features/chat/chat-page';

export const metadata: Metadata = { title: 'Chat | RiskSphere' };
export default function Page() { return <ProtectedRoute><Suspense fallback={null}><ChatPage /></Suspense></ProtectedRoute>; }
