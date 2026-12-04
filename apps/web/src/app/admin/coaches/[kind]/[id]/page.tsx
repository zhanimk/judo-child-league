import { notFound } from 'next/navigation';
import { PlatformShell } from '../../../../../components/layout/platform-shell';
import { AdminCoachDetail } from '../../../../../features/coaches/admin-coach-detail';
export default async function Page({ params }: { params: Promise<{ id: string; kind: string }> }) {
  const { id, kind } = await params;
  if (!['profile', 'manual'].includes(kind)) notFound();
  return (
    <PlatformShell>
      <AdminCoachDetail id={id} kind={kind as 'profile' | 'manual'} />
    </PlatformShell>
  );
}
