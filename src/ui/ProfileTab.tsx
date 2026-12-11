import { MasterSection } from './MasterSection';
import { ProfileForm } from './ProfileForm';
import { ResumesSection } from './ResumesSection';

export function ProfileTab() {
  return (
    <div className="stack">
      <ResumesSection />
      <MasterSection />
      <ProfileForm />
    </div>
  );
}
