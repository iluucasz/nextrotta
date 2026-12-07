'use client';

import { AppShell } from '@/components/app-shell';
import { LibraryApp } from '@/components/library/library-app';
import { LoadingShell } from '@/components/page-skeleton';
import { useAppSession } from '@/hooks/use-app-session';
import { useTechnicianVisibility } from '@/hooks/use-technician-visibility';
import '../../admin/dashboard-gerencial/management-dashboard.css';

export default function TechnicianLibraryPage() {
  const { user, loading } = useAppSession();
  const { loading: visibilityLoading, blocked } = useTechnicianVisibility({ page: 'library' });
  if (loading || visibilityLoading || blocked || !user) return <LoadingShell role="technician" />;
  return (
    <AppShell role="technician" userName={user.name || user.email}>
      <LibraryApp mode="technician" />
    </AppShell>
  );
}
