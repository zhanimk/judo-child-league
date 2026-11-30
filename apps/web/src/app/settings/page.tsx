import { PlatformShell } from '../../components/layout/platform-shell';
import { AccountSettings } from '../../features/auth/account-settings';
export default function Page() {
  return (
    <PlatformShell>
      <AccountSettings />
    </PlatformShell>
  );
}
