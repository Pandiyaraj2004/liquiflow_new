import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { useAsyncAction } from '../../hooks/useAsyncAction.js';
import { adminApiFetch, ApiError } from '../../services/apiClient.js';
import { tokens } from '../../styles/tokens.js';
import GlassCard from '../../components/common/GlassCard.jsx';
import Input from '../../components/common/Input.jsx';
import Button from '../../components/common/Button.jsx';
import Skeleton from '../../components/common/Skeleton.jsx';

// Mirrors platformSettingsService.js's MAX_PLATFORM_FEE_PERCENT — duplicated
// (not imported) because the frontend and backend are separate deployable
// bundles with no shared package, the same cross-boundary mirroring
// MerchantRegister.jsx already does for its own password-strength constant.
const MAX_PLATFORM_FEE_PERCENT = 10;

// Client-side mirror of adminRoutes.js's validateSettingsBody — same
// acceptable ranges, phrased as short field captions instead of the
// server's full sentences. Keyed by field name so it composes directly
// with the `fieldErrors` state a 400 response also populates.
function validateFields(form) {
  const errors = {};

  const feeRaw = String(form.platformFeePercent).trim();
  const fee = Number(feeRaw);
  if (feeRaw === '' || !Number.isFinite(fee) || fee < 0 || fee > MAX_PLATFORM_FEE_PERCENT) {
    errors.platformFeePercent = `Enter a number between 0 and ${MAX_PLATFORM_FEE_PERCENT}.`;
  }

  const daysRaw = String(form.defaultVaultMaturityDays).trim();
  const days = Number(daysRaw);
  if (daysRaw === '' || !Number.isFinite(days) || days <= 0) {
    errors.defaultVaultMaturityDays = 'Enter a positive number of days.';
  }

  return errors;
}

export default function PlatformSettings() {
  // Last values CONFIRMED by the server — from the initial GET, or echoed
  // back by a successful PUT. Deliberately kept separate from `form` below:
  // the top-of-page maintenance banner reads ONLY this, never the live
  // checkbox state, so an admin who ticks the box but hasn't hit Save yet
  // isn't told the platform is blocking transactions before that's real.
  const [liveSettings, setLiveSettings] = useState(null);
  const [isDefault, setIsDefault] = useState(false);

  // Editable draft. Numeric fields are kept as strings so the input can
  // hold intermediate typing states (e.g. "" or "2.") without fighting the
  // user — parsed to numbers only at validate/save time.
  const [form, setForm] = useState({ platformFeePercent: '', defaultVaultMaturityDays: '', maintenanceMode: false });

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [saved, setSaved] = useState(false);

  const { submitting: saving, error: saveError, setError: setSaveError, run: runSave } = useAsyncAction();

  async function load() {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await adminApiFetch('/admin/settings');
      const { platformFeePercent, defaultVaultMaturityDays, maintenanceMode, isDefault: resultIsDefault } = result;
      setLiveSettings({ platformFeePercent, defaultVaultMaturityDays, maintenanceMode });
      setIsDefault(Boolean(resultIsDefault));
      setForm({
        platformFeePercent: String(platformFeePercent),
        defaultVaultMaturityDays: String(defaultVaultMaturityDays),
        maintenanceMode: Boolean(maintenanceMode),
      });
    } catch (err) {
      setLoadError(err.message || 'Failed to load platform settings.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  function handleFieldChange(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setSaved(false);
    setSaveError(null);
    setFieldErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  async function handleSave() {
    setSaved(false);
    const errors = validateFields(form);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    const body = {
      platformFeePercent: Number(form.platformFeePercent),
      defaultVaultMaturityDays: Number(form.defaultVaultMaturityDays),
      maintenanceMode: Boolean(form.maintenanceMode),
    };

    const result = await runSave(async () => {
      try {
        return await adminApiFetch('/admin/settings', { method: 'PUT', body });
      } catch (err) {
        // Surface per-field messages from a 400 ({message, errors: [{field,
        // message}]}) the same way OnboardingWizard.jsx reads err.body.errors
        // — but keyed by field so each Input gets its own inline error
        // instead of one merged sentence. Re-thrown so useAsyncAction's own
        // catch still records err.message as the general banner below.
        if (err instanceof ApiError && Array.isArray(err.body?.errors)) {
          const mapped = {};
          for (const fieldError of err.body.errors) {
            if (fieldError.field) mapped[fieldError.field] = fieldError.message;
          }
          setFieldErrors(mapped);
        }
        throw err;
      }
    });

    if (result) {
      setLiveSettings({
        platformFeePercent: result.platformFeePercent,
        defaultVaultMaturityDays: result.defaultVaultMaturityDays,
        maintenanceMode: result.maintenanceMode,
      });
      setForm({
        platformFeePercent: String(result.platformFeePercent),
        defaultVaultMaturityDays: String(result.defaultVaultMaturityDays),
        maintenanceMode: Boolean(result.maintenanceMode),
      });
      // A save just happened, so — regardless of what the initial GET said
      // — this is no longer "no admin has ever saved settings."
      setIsDefault(false);
      setFieldErrors({});
      setSaved(true);
    }
  }

  if (loading) {
    return (
      <div className="flex max-w-2xl flex-col gap-6 p-6">
        <div className="flex flex-col gap-2">
          <Skeleton width="12rem" height="1.25rem" />
          <Skeleton width="22rem" height="0.875rem" />
        </div>
        <GlassCard className="flex flex-col gap-6">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col gap-2">
              <Skeleton width="10rem" height="0.875rem" />
              <Skeleton variant="rect" height="2.5rem" />
              <Skeleton width="18rem" height="0.75rem" />
            </div>
          ))}
          <div className="flex justify-end">
            <Skeleton variant="rect" width="7rem" height="2.25rem" />
          </div>
        </GlassCard>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex max-w-2xl flex-col gap-4 p-6">
        <p role="alert" className="text-sm text-accent-alert">
          {loadError}
        </p>
        <Button onClick={load}>Retry</Button>
      </div>
    );
  }

  const maintenanceIsLive = liveSettings?.maintenanceMode === true;

  return (
    <div className="flex max-w-2xl flex-col gap-6 p-6">
      {maintenanceIsLive && (
        <motion.div
          role="alert"
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: 'easeOut' }}
          className="flex items-start gap-3 rounded-2xl border border-accent-alert bg-accent-alert px-4 py-3 shadow-sm"
        >
          <span aria-hidden="true" className="mt-0.5 text-xl leading-none text-ink-primary-light">
            ⛔
          </span>
          <div className="flex flex-col gap-0.5">
            <p className="text-sm font-bold text-ink-primary-light">
              Maintenance mode is ON — the platform is blocking every new transaction right now.
            </p>
            <p className="text-xs text-ink-primary-light/90">
              POST /api/transactions/capture is returning 503 for both real captures and the Developer Sandbox,
              platform-wide, until you turn this off below.
            </p>
          </div>
        </motion.div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold">Platform Settings</h1>
          <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
            Low-level global configuration: platform fee, default vault maturity expectation, and maintenance mode.
          </p>
        </div>
        {isDefault && (
          <span className="w-fit rounded-full bg-surface-light-elevated px-3 py-1 text-xs font-medium text-ink-muted-light dark:bg-surface-dark-elevated dark:text-ink-muted-dark">
            Showing documented defaults — no admin has saved settings yet
          </span>
        )}
      </div>

      <GlassCard className="flex flex-col gap-6">
        <div className="flex flex-col gap-1.5">
          <Input
            label="Platform fee percent"
            id="platformFeePercent"
            type="number"
            inputMode="decimal"
            min="0"
            max={MAX_PLATFORM_FEE_PERCENT}
            step="0.01"
            value={form.platformFeePercent}
            onChange={(e) => handleFieldChange('platformFeePercent', e.target.value)}
            error={fieldErrors.platformFeePercent}
          />
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
            Deducted from every captured transaction. This is live — enforced server-side up to a hard{' '}
            {MAX_PLATFORM_FEE_PERCENT}% cap.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <Input
            label="Default vault maturity days"
            id="defaultVaultMaturityDays"
            type="number"
            inputMode="numeric"
            min="1"
            step="1"
            value={form.defaultVaultMaturityDays}
            onChange={(e) => handleFieldChange('defaultVaultMaturityDays', e.target.value)}
            error={fieldErrors.defaultVaultMaturityDays}
          />
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
            This is the platform's stated default expectation for onboarding and support purposes — it's saved and
            fully auditable, but it does not override the fixed per-risk-tier hold durations that every real
            transaction actually uses (Low T+3, Medium T+5, High T+7 days).
          </p>
        </div>

        <div className="flex flex-col gap-2 rounded-xl border border-accent-alert/30 p-3">
          <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium" htmlFor="maintenanceMode">
            <input
              id="maintenanceMode"
              type="checkbox"
              checked={form.maintenanceMode}
              onChange={(e) => handleFieldChange('maintenanceMode', e.target.checked)}
              aria-describedby="maintenanceMode-caption"
              style={{ accentColor: tokens.accent.alert }}
              className="h-4 w-4 shrink-0 rounded border-border-token-light focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-alert/40 dark:border-border-token-dark"
            />
            Maintenance mode
          </label>
          <p id="maintenanceMode-caption" className="text-xs text-accent-onlight-alert dark:text-accent-alert">
            When enabled, ALL new transaction capture — including the Developer Sandbox — is blocked platform-wide
            until disabled.
          </p>
          {fieldErrors.maintenanceMode && <p className="text-xs text-accent-alert">{fieldErrors.maintenanceMode}</p>}
        </div>

        {saveError && (
          <p role="alert" className="text-sm text-accent-alert">
            {saveError}
          </p>
        )}
        {saved && !saveError && (
          <p role="status" className="text-sm text-accent-liquid">
            Platform settings saved.
          </p>
        )}

        <div className="flex justify-end">
          <Button onClick={handleSave} disabled={saving} loading={saving}>
            Save Changes
          </Button>
        </div>
      </GlassCard>
    </div>
  );
}
