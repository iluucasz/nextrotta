'use client';

import { AppShell } from '@/components/app-shell';
import { LibraryApp } from '@/components/library/library-app';
import { LoadingShell } from '@/components/page-skeleton';
import { useAppSession } from '@/hooks/use-app-session';
import '../dashboard-gerencial/management-dashboard.css';

export default function AdminLibraryPage() {
  const { user, loading } = useAppSession();
  if (loading || !user) return <LoadingShell role="admin" />;
  return (
    <AppShell role="admin" userName={user.name || user.email}>
      <LibraryApp mode="admin" />
    </AppShell>
  );
}
