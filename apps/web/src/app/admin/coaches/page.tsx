import { PlatformShell } from '../../../components/layout/platform-shell';
import { AdminCoachDirectory } from '../../../features/coaches/admin-directory';
export default function Page() {
  return (
    <PlatformShell>
      <AdminCoachDirectory />
    </PlatformShell>
  );
}
