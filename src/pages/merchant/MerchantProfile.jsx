import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { useAsyncAction } from '../../hooks/useAsyncAction.js';
import { apiFetch } from '../../services/apiClient.js';
import { toDate } from '../../utils/firestoreTime.js';
import GlassCard from '../../components/common/GlassCard.jsx';
import Input from '../../components/common/Input.jsx';
import Button from '../../components/common/Button.jsx';
import DetailRow from '../../components/common/DetailRow.jsx';
import StatusBadge from '../../components/common/StatusBadge.jsx';

// Editable fields go through PATCH /merchants/me/profile's allowlist
// (merchantProfileService.js). businessName/entityType/industryVector/
// targetVolume/currency are NOT editable here — they're onboarding-set
// (businessName/entityType/industryVector/targetVolume) or exclusively
// financial-service-mutated (currency lives on /merchant_balances) —
// displayed read-only below instead, consistent with the same boundary
// LinkedFundingSettings.jsx already draws around funding fields.
const EDITABLE_FIELDS = [
  { key: 'ownerName', label: 'Owner name', placeholder: 'Jane Doe' },
  { key: 'businessRegistrationNumber', label: 'Business registration number', placeholder: 'REG-123456' },
  { key: 'gstNumber', label: 'GST number (optional)', placeholder: 'GSTIN1234' },
  { key: 'mobileNumber', label: 'Mobile number', placeholder: '+1 555 000 1234' },
  { key: 'address', label: 'Address', placeholder: '123 Market St' },
  { key: 'country', label: 'Country', placeholder: 'United States' },
  { key: 'website', label: 'Website (optional)', placeholder: 'https://example.com' },
];

function formatDate(value) {
  const d = toDate(value);
  return d ? d.toLocaleDateString() : '—';
}

export default function MerchantProfile() {
  const navigate = useNavigate();
  const { merchantProfile, refreshProfile, logout } = useAuth();
  const [values, setValues] = useState({});
  const [aov, setAov] = useState('');
  const [hydrated, setHydrated] = useState(false);
  const [saved, setSaved] = useState(false);
  const fileInputRef = useRef(null);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoError, setPhotoError] = useState(null);

  const { submitting: saving, error: saveError, setError: setSaveError, run: runSave } = useAsyncAction();

  // Pre-fill once from the live profile, not on every context update —
  // otherwise an in-progress edit would get clobbered the moment
  // refreshProfile() re-runs after an unrelated action elsewhere in the app
  // (same rationale as LinkedFundingSettings.jsx's identical guard).
  useEffect(() => {
    if (merchantProfile && !hydrated) {
      const next = {};
      for (const field of EDITABLE_FIELDS) {
        next[field.key] = merchantProfile[field.key] || '';
      }
      setValues(next);
      setAov(merchantProfile.averageOrderValue != null ? String(merchantProfile.averageOrderValue) : '');
      setHydrated(true);
    }
  }, [merchantProfile, hydrated]);

  if (!merchantProfile) {
    return (
      <div className="flex max-w-3xl flex-col gap-6 p-6">
        <GlassCard className="animate-pulse">
          <div className="h-4 w-1/3 rounded bg-black/10 dark:bg-white/10" />
        </GlassCard>
      </div>
    );
  }

  function handleChange(key, value) {
    setValues((prev) => ({ ...prev, [key]: value }));
    setSaved(false);
  }

  async function handleSave() {
    setSaved(false);
    const body = {};
    for (const field of EDITABLE_FIELDS) {
      if (values[field.key]) body[field.key] = values[field.key];
    }
    if (aov.trim()) {
      const parsed = Number(aov);
      if (!Number.isFinite(parsed) || parsed < 0) {
        setSaveError('Average order value must be a non-negative number.');
        return;
      }
      body.averageOrderValue = parsed;
    }
    if (Object.keys(body).length === 0) {
      setSaveError('Enter at least one field before saving.');
      return;
    }

    const result = await runSave(() => apiFetch('/merchants/me/profile', { method: 'PATCH', body }));
    if (result) {
      setSaved(true);
      await refreshProfile();
    }
  }

  async function handleLogout() {
    await logout();
    navigate('/login', { replace: true });
  }

  async function handlePhotoSelected(event) {
    const file = event.target.files?.[0];
    event.target.value = ''; // allow re-selecting the same file later
    if (!file) return;

    setPhotoError(null);
    setPhotoUploading(true);
    try {
      const formData = new FormData();
      formData.append('photo', file);
      await apiFetch('/merchants/me/profile/photo', { method: 'POST', body: formData });
      await refreshProfile();
    } catch (err) {
      setPhotoError(err.message || 'Failed to upload photo.');
    } finally {
      setPhotoUploading(false);
    }
  }

  const initials = (merchantProfile.ownerName || merchantProfile.businessName || '?').slice(0, 2).toUpperCase();

  return (
    <div className="flex max-w-3xl flex-col gap-6 p-6">
      <div>
        <h1 className="text-lg font-semibold">Merchant Profile</h1>
        <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
          Manage your business profile and view your current risk and settlement status.
        </p>
      </div>

      <GlassCard className="flex items-center gap-4">
        {merchantProfile.profilePhotoUrl ? (
          <img
            src={merchantProfile.profilePhotoUrl}
            alt="Profile"
            className="h-16 w-16 rounded-full object-cover ring-1 ring-border-token-light dark:ring-border-token-dark"
          />
        ) : (
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-accent-liquid/15 text-lg font-semibold text-accent-onlight-liquid dark:text-accent-liquid">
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
            {merchantProfile.profilePhotoUrl ? 'Change photo' : 'Upload photo'}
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
        <h2 className="text-sm font-semibold">Business overview</h2>
        <DetailRow label="Business name" value={merchantProfile.businessName || '—'} />
        <DetailRow label="Business type" value={merchantProfile.entityType || '—'} />
        <DetailRow label="Industry" value={merchantProfile.industryVector || '—'} />
        <DetailRow label="Email" value={merchantProfile.email || '—'} />
        <DetailRow label="Currency" value={merchantProfile.currency || '—'} />
        <DetailRow label="Monthly transaction volume" value={merchantProfile.targetVolume || '—'} />
        <DetailRow
          label="Account status"
          value={<StatusBadge value={merchantProfile.accountStatus} />}
        />
      </GlassCard>

      <GlassCard className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold">Risk & settlement</h2>
        <DetailRow label="Current risk score" value={`${merchantProfile.currentRiskScore ?? '—'} / 100`} />
        <DetailRow
          label="Risk tier"
          value={
            <span className="flex items-center gap-2">
              <StatusBadge value={merchantProfile.effectiveRiskTier} />
              {merchantProfile.tierWasOverridden && (
                <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark">(admin override)</span>
              )}
            </span>
          }
        />
        <DetailRow label="Reserve percentage" value={`${merchantProfile.reservePercentage ?? '—'}%`} />
        <DetailRow label="Rolling settlement days" value={`T+${merchantProfile.rollingSettlementDays ?? '—'} days`} />
        <DetailRow label="Profile completion" value={`${merchantProfile.profileCompletionPercentage ?? 0}%`} />
        <DetailRow label="Created" value={formatDate(merchantProfile.createdAt)} />
        <DetailRow label="Last updated" value={formatDate(merchantProfile.updatedAt)} />
      </GlassCard>

      <GlassCard className="flex flex-col gap-4">
        <h2 className="text-sm font-semibold">Edit profile details</h2>
        {EDITABLE_FIELDS.map((field) => (
          <Input
            key={field.key}
            label={field.label}
            type="text"
            value={values[field.key] || ''}
            onChange={(e) => handleChange(field.key, e.target.value)}
            placeholder={field.placeholder}
          />
        ))}
        <Input
          label="Average order value (optional)"
          type="number"
          min="0"
          step="0.01"
          value={aov}
          onChange={(e) => {
            setAov(e.target.value);
            setSaved(false);
          }}
          placeholder="49.99"
        />

        {saveError && (
          <p role="alert" className="text-sm text-accent-alert">
            {saveError}
          </p>
        )}
        {saved && !saveError && (
          <p role="status" className="text-sm text-accent-liquid">
            Profile saved.
          </p>
        )}

        <div className="flex justify-end">
          <Button onClick={handleSave} disabled={saving} loading={saving}>
            Save Changes
          </Button>
        </div>
      </GlassCard>

      <div className="flex justify-end">
        <Button variant="secondary" onClick={handleLogout}>
          Log Out
        </Button>
      </div>
    </div>
  );
}
