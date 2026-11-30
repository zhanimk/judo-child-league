import { PlatformShell } from '../../../../components/layout/platform-shell';
import { Announcer } from '../../../../features/control/announcer';
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <PlatformShell>
      <Announcer tournamentId={id} />
    </PlatformShell>
  );
}
