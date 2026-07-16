import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAdminAuth } from '../../context/AdminAuthContext.jsx';
import { adminApiFetch } from '../../services/apiClient.js';
import { toDate } from '../../utils/firestoreTime.js';
import GlassCard from '../../components/common/GlassCard.jsx';
import Button from '../../components/common/Button.jsx';
import DetailRow from '../../components/common/DetailRow.jsx';
import StatusBadge from '../../components/common/StatusBadge.jsx';
import Skeleton from '../../components/common/Skeleton.jsx';

export default function AdminProfile() {
  const navigate = useNavigate();
  const { logout } = useAdminAuth();
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const fileInputRef = useRef(null);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoError, setPhotoError] = useState(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const result = await adminApiFetch('/admin/profile');
      setProfile(result);
    } catch (err) {
      setError(err.message || 'Failed to load admin profile.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handlePhotoSelected(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setPhotoError(null);
    setPhotoUploading(true);
    try {
      const formData = new FormData();
      formData.append('photo', file);
      await adminApiFetch('/admin/profile/photo', { method: 'POST', body: formData });
      await load();
    } catch (err) {
      setPhotoError(err.message || 'Failed to upload photo.');
    } finally {
      setPhotoUploading(false);
    }
  }

  function handleLogout() {
    logout();
    navigate('/admin/login', { replace: true });
  }

  if (loading) {
    return (
      <div className="flex max-w-2xl flex-col gap-6 p-6">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="flex max-w-2xl flex-col gap-4 p-6">
        <p role="alert" className="text-sm text-accent-alert">
          {error || 'Profile unavailable.'}
        </p>
        <Button onClick={load}>Retry</Button>
      </div>
    );
  }

  const initials = profile.name.slice(0, 2).toUpperCase();

  return (
    <div className="flex max-w-2xl flex-col gap-6 p-6">
      <div>
        <h1 className="text-lg font-semibold">Admin Profile</h1>
        <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
          Your platform administrator account details.
        </p>
      </div>

      <GlassCard className="flex items-center gap-4">
        {profile.photoUrl ? (
          <img
            src={profile.photoUrl}
            alt="Profile"
            className="h-16 w-16 rounded-full object-cover ring-1 ring-border-token-light dark:ring-border-token-dark"
          />
        ) : (
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-accent-reserve/15 text-lg font-semibold text-accent-onlight-reserve dark:text-accent-reserve">
            {initials}
          </div>
        )}
        <div className="flex flex-col gap-1">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={handlePhotoSelected}
          />
          <Button
            type="button"
            variant="secondary"
            onClick={() => fileInputRef.current?.click()}
            disabled={photoUploading}
            loading={photoUploading}
          >
            {profile.photoUrl ? 'Change photo' : 'Upload photo'}
          </Button>
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">PNG, JPEG, WEBP, or GIF — up to 5MB.</p>
          {photoError && (
            <p role="alert" className="text-xs text-accent-alert">
              {photoError}
            </p>
          )}
        </div>
      </GlassCard>

      <GlassCard className="flex flex-col gap-3">
        <DetailRow label="Name" value={profile.name} />
        <DetailRow label="Username" value={profile.username} mono />
        <DetailRow label="Email" value={profile.email || '—'} />
        <DetailRow label="Role" value={<StatusBadge value={profile.role} />} />
        <DetailRow label="Account status" value={<StatusBadge value={profile.accountStatus} />} />
        <DetailRow label="System version" value={profile.systemVersion} mono />
        <DetailRow
          label="Last login"
          value={profile.lastLogin ? toDate(profile.lastLogin)?.toLocaleString() : 'This session'}
        />
      </GlassCard>

      <div className="flex justify-end">
        <Button variant="secondary" onClick={handleLogout}>
          Log Out
        </Button>
      </div>
    </div>
  );
}
