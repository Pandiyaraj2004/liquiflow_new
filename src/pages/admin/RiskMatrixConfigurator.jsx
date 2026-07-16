import { useEffect, useMemo, useState } from 'react';
import { useAsyncAction } from '../../hooks/useAsyncAction.js';
import { adminApiFetch } from '../../services/apiClient.js';
import GlassCard from '../../components/common/GlassCard.jsx';
import Input from '../../components/common/Input.jsx';
import Button from '../../components/common/Button.jsx';
import Skeleton from '../../components/common/Skeleton.jsx';
import StatusBadge from '../../components/common/StatusBadge.jsx';

// riskEngine.js's hardcoded constants (CLAUDE.md invariant #9's reference
// tables), ALSO the exact literal body GET /admin/risk-config returns when
// isDefault:true (adminRoutes.js) — the one and only source "Revert to
// Defaults" resets the form to. Kept as plain numbers here; the form itself
// stores strings (see toFormStrings) so a number input can hold an
// in-progress edit like "" or "4" without being coerced mid-keystroke.
const HARDCODED_DEFAULTS = {
  industryWeights: {
    GROCERY: 0,
    ELECTRONICS: 15,
    FASHION: 10,
    CLOTHING: 8,
    SUBSCRIPTION_SERVICES: 20,
    TRAVEL: 30,
    ROOM_BOOKING: 35,
    GAMING: 25,
    CRYPTO: 40,
    OTHERS: 18,
  },
  geoWeights: { mismatch: 20, highRiskRegion: 15 },
  velocityWeight: 35,
  refundConfig: { threshold: 15, weight: 20 },
  tierBoundaries: { lowMax: 30, mediumMax: 65 },
};

const WEIGHT_ERROR = 'Must be a number between 0 and 100.';

// Industry weight fields are generated from whatever keys the loaded config
// actually has (HARDCODED_DEFAULTS or the server's persisted industryWeights)
// rather than a fixed 4-field array, so a new industry added to riskEngine.js's
// INDUSTRY_WEIGHTS shows up here automatically. SUBSCRIPTION_SERVICES ->
// "Subscription Services" etc. — no separate hardcoded label list to keep in
// sync.
function industryLabel(key) {
  return key
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

// Every numeric field lives in form state as a STRING (raw input value) —
// parsed to a Number only at validation/submit time — mirroring the
// numeric-input convention already used for SettlementLedger's risk
// min/max filters and MerchantProfile's average-order-value field.
function toFormStrings(config) {
  return {
    industryWeights: Object.fromEntries(
      Object.entries(config.industryWeights).map(([key, value]) => [key, String(value)])
    ),
    geoWeights: {
      mismatch: String(config.geoWeights.mismatch),
      highRiskRegion: String(config.geoWeights.highRiskRegion),
    },
    velocityWeight: String(config.velocityWeight),
    refundConfig: {
      threshold: String(config.refundConfig?.threshold ?? HARDCODED_DEFAULTS.refundConfig.threshold),
      weight: String(config.refundConfig?.weight ?? HARDCODED_DEFAULTS.refundConfig.weight),
    },
    tierBoundaries: {
      lowMax: String(config.tierBoundaries.lowMax),
      mediumMax: String(config.tierBoundaries.mediumMax),
    },
  };
}

function toRequestBody(form) {
  return {
    industryWeights: Object.fromEntries(
      Object.entries(form.industryWeights).map(([key, value]) => [key, Number(value)])
    ),
    geoWeights: {
      mismatch: Number(form.geoWeights.mismatch),
      highRiskRegion: Number(form.geoWeights.highRiskRegion),
    },
    velocityWeight: Number(form.velocityWeight),
    refundConfig: {
      threshold: Number(form.refundConfig.threshold),
      weight: Number(form.refundConfig.weight),
    },
    tierBoundaries: {
      lowMax: Number(form.tierBoundaries.lowMax),
      mediumMax: Number(form.tierBoundaries.mediumMax),
    },
  };
}

function isValidWeight(raw) {
  if (raw === '' || raw === null || raw === undefined) return false;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 100;
}

// Mirrors riskConfigService.js's validateRiskConfigBody EXACTLY (same
// bounds, same dotted field names as its `errors[].field`) so a
// server-returned 400's field errors and this client-side pre-check can
// share ONE fieldErrors map — a field either got rejected before the
// request went out, or came back rejected from the server, and either way
// the same key lights up the same Input.
function validateForm(form) {
  const errors = {};

  for (const key of Object.keys(form.industryWeights)) {
    if (!isValidWeight(form.industryWeights[key])) {
      errors[`industryWeights.${key}`] = WEIGHT_ERROR;
    }
  }
  if (!isValidWeight(form.geoWeights.mismatch)) {
    errors['geoWeights.mismatch'] = WEIGHT_ERROR;
  }
  if (!isValidWeight(form.geoWeights.highRiskRegion)) {
    errors['geoWeights.highRiskRegion'] = WEIGHT_ERROR;
  }
  if (!isValidWeight(form.velocityWeight)) {
    errors.velocityWeight = WEIGHT_ERROR;
  }

  // Mirrors riskConfigService.js's validateRefundConfig: threshold must be
  // a whole number greater than 0 (not the [0,100] weight bound), weight is
  // a normal [0,100] weight.
  const thresholdRaw = form.refundConfig.threshold;
  const thresholdNum = Number(thresholdRaw);
  if (thresholdRaw === '' || !Number.isFinite(thresholdNum) || thresholdNum <= 0) {
    errors['refundConfig.threshold'] = 'Must be a number greater than 0.';
  }
  if (!isValidWeight(form.refundConfig.weight)) {
    errors['refundConfig.weight'] = WEIGHT_ERROR;
  }

  const lowMaxRaw = form.tierBoundaries.lowMax;
  const lowMaxNum = Number(lowMaxRaw);
  const lowMaxValid = lowMaxRaw !== '' && Number.isFinite(lowMaxNum) && lowMaxNum >= 1 && lowMaxNum <= 99;
  if (!lowMaxValid) {
    errors['tierBoundaries.lowMax'] = 'Must be a number between 1 and 99.';
  }

  const mediumMaxRaw = form.tierBoundaries.mediumMax;
  const mediumMaxNum = Number(mediumMaxRaw);
  const mediumMaxValid =
    lowMaxValid && mediumMaxRaw !== '' && Number.isFinite(mediumMaxNum) && mediumMaxNum > lowMaxNum && mediumMaxNum < 100;
  if (!mediumMaxValid) {
    errors['tierBoundaries.mediumMax'] = lowMaxValid
      ? 'Must be greater than Low max and less than 100.'
      : 'Fix Low max before setting Medium max.';
  }

  return errors;
}

// Live-computed score ranges for the caption under Risk Tier Boundaries —
// falls back to "?" for a boundary that isn't currently a valid number
// rather than rendering NaN.
function tierPreview(form) {
  const lowMaxNum = Number(form.tierBoundaries.lowMax);
  const mediumMaxNum = Number(form.tierBoundaries.mediumMax);
  const lowMaxOk = form.tierBoundaries.lowMax !== '' && Number.isFinite(lowMaxNum);
  const mediumMaxOk = form.tierBoundaries.mediumMax !== '' && Number.isFinite(mediumMaxNum);
  return {
    low: `0–${lowMaxOk ? lowMaxNum : '?'}`,
    medium: `${lowMaxOk ? lowMaxNum + 1 : '?'}–${mediumMaxOk ? mediumMaxNum : '?'}`,
    high: `${mediumMaxOk ? mediumMaxNum + 1 : '?'}–100`,
  };
}

export default function RiskMatrixConfigurator() {
  const [form, setForm] = useState(null); // null while the initial GET is in flight/failed
  const [isDefault, setIsDefault] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [serverErrors, setServerErrors] = useState({});
  const [saved, setSaved] = useState(false);

  const { submitting, error: saveError, setError: setSaveError, run } = useAsyncAction();

  async function load() {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await adminApiFetch('/admin/risk-config');
      setForm(toFormStrings(result));
      setIsDefault(Boolean(result.isDefault));
    } catch (err) {
      setLoadError(err.message || 'Failed to load risk configuration.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  // Client-side mirror of the server's validation, recomputed on every
  // keystroke so the Save button disables itself before an invalid value
  // ever reaches the network — not just a submit-time check.
  const clientErrors = useMemo(() => (form ? validateForm(form) : {}), [form]);
  const hasClientErrors = Object.keys(clientErrors).length > 0;
  // Server errors win where both exist (they're cleared on every edit
  // below, so if one is showing it describes the form exactly as last
  // submitted); client errors cover everything else, including values the
  // user has changed since that last submit.
  const fieldErrors = { ...clientErrors, ...serverErrors };

  function clearFeedback() {
    setSaved(false);
    setServerErrors({});
    setSaveError(null);
  }

  function updateIndustryWeight(key, value) {
    setForm((prev) => ({ ...prev, industryWeights: { ...prev.industryWeights, [key]: value } }));
    clearFeedback();
  }

  function updateGeoWeight(key, value) {
    setForm((prev) => ({ ...prev, geoWeights: { ...prev.geoWeights, [key]: value } }));
    clearFeedback();
  }

  function updateVelocityWeight(value) {
    setForm((prev) => ({ ...prev, velocityWeight: value }));
    clearFeedback();
  }

  function updateRefundConfig(key, value) {
    setForm((prev) => ({ ...prev, refundConfig: { ...prev.refundConfig, [key]: value } }));
    clearFeedback();
  }

  function updateTierBoundary(key, value) {
    setForm((prev) => ({ ...prev, tierBoundaries: { ...prev.tierBoundaries, [key]: value } }));
    clearFeedback();
  }

  // Client-side only, per spec — resets the FORM to riskEngine.js's
  // defaults but does not call the API. The admin still has to review and
  // click Save to actually persist (and go live with) the revert.
  function handleRevert() {
    setForm(toFormStrings(HARDCODED_DEFAULTS));
    clearFeedback();
  }

  async function handleSave() {
    setSaved(false);
    setServerErrors({});
    if (hasClientErrors) return;

    const result = await run(async () => {
      try {
        return await adminApiFetch('/admin/risk-config', { method: 'PUT', body: toRequestBody(form) });
      } catch (err) {
        if (err.status === 400 && Array.isArray(err.body?.errors)) {
          setServerErrors(Object.fromEntries(err.body.errors.map((e) => [e.field, e.message])));
        }
        throw err;
      }
    });

    if (result) {
      // Resync from the persisted response (echoes back exactly what was
      // sent, but this is the same "trust the server's return value over
      // local state" idiom AdminProfile.jsx uses after a photo upload)
      // rather than assuming the request body is now the source of truth.
      setForm(toFormStrings(result));
      // An admin has now saved a config, by definition — isDefault only
      // ever described "has anyone ever saved one", and the PUT response
      // itself carries no isDefault field to read this back from.
      setIsDefault(false);
      setSaved(true);
    }
  }

  if (loading) {
    return (
      <div className="flex flex-col gap-6 p-6">
        <div className="flex flex-col gap-2">
          <Skeleton variant="text" width="14rem" height="1.5rem" />
          <Skeleton variant="text" width="26rem" height="1rem" />
        </div>
        {[10, 2, 1, 2, 2].map((fieldCount, i) => (
          <GlassCard key={i} className="flex flex-col gap-4">
            <Skeleton variant="text" width="12rem" height="1.25rem" />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: fieldCount }).map((_, j) => (
                <Skeleton key={j} variant="rect" width="100%" height="2.75rem" />
              ))}
            </div>
          </GlassCard>
        ))}
      </div>
    );
  }

  if (loadError || !form) {
    return (
      <div className="flex max-w-2xl flex-col gap-4 p-6">
        <h1 className="text-lg font-semibold">Risk Matrix Configurator</h1>
        <p role="alert" className="text-sm text-accent-alert">
          {loadError || 'Risk configuration unavailable.'}
        </p>
        <Button onClick={load}>Retry</Button>
      </div>
    );
  }

  const preview = tierPreview(form);

  return (
    <div className="flex flex-col gap-6 p-6">
      <div>
        <h1 className="text-lg font-semibold">Risk Matrix Configurator</h1>
        <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
          Tune the industry, geographic, and velocity weights riskEngine.js scores every transaction with, and the
          score boundaries between risk tiers.
        </p>
      </div>

      {isDefault && (
        <GlassCard tint="reserve" className="flex flex-wrap items-center gap-3 py-4">
          <span className="inline-flex items-center rounded-full bg-accent-reserve/15 px-2.5 py-0.5 text-xs font-medium text-accent-onlight-reserve ring-1 ring-inset ring-accent-reserve/30 dark:text-accent-reserve">
            System defaults
          </span>
          <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
            No admin has ever saved a configuration — the values below are riskEngine.js's hardcoded defaults, shown
            here for transparency rather than a blank form.
          </p>
        </GlassCard>
      )}

      <GlassCard className="flex flex-col gap-4" delay={0}>
        <div>
          <h2 className="text-base font-semibold">Industry Vector Weights</h2>
          <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
            Added to a transaction's risk score based on the merchant's industry vector.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Object.keys(form.industryWeights).map((key) => (
            <Input
              key={key}
              label={`${industryLabel(key)} weight`}
              type="number"
              min="0"
              max="100"
              step="1"
              value={form.industryWeights[key]}
              onChange={(e) => updateIndustryWeight(key, e.target.value)}
              error={fieldErrors[`industryWeights.${key}`]}
            />
          ))}
        </div>
      </GlassCard>

      <GlassCard className="flex flex-col gap-4" delay={0.05}>
        <div>
          <h2 className="text-base font-semibold">Geographic Weights</h2>
          <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
            Mismatch and high-risk region are independent flags that STACK additively — a transaction on a
            mismatched card/IP country that is also a high-risk region adds both weights together, not just the
            larger of the two.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Country mismatch"
            type="number"
            min="0"
            max="100"
            step="1"
            value={form.geoWeights.mismatch}
            onChange={(e) => updateGeoWeight('mismatch', e.target.value)}
            error={fieldErrors['geoWeights.mismatch']}
          />
          <Input
            label="High-risk region"
            type="number"
            min="0"
            max="100"
            step="1"
            value={form.geoWeights.highRiskRegion}
            onChange={(e) => updateGeoWeight('highRiskRegion', e.target.value)}
            error={fieldErrors['geoWeights.highRiskRegion']}
          />
        </div>
      </GlassCard>

      <GlassCard className="flex flex-col gap-4" delay={0.1}>
        <div>
          <h2 className="text-base font-semibold">Velocity Weight</h2>
          <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
            Applied when the same card is reused more than 3 times within a rolling 60-second window.
          </p>
        </div>
        <Input
          label="Velocity weight"
          type="number"
          min="0"
          max="100"
          step="1"
          className="max-w-xs"
          value={form.velocityWeight}
          onChange={(e) => updateVelocityWeight(e.target.value)}
          error={fieldErrors.velocityWeight}
        />
      </GlassCard>

      <GlassCard className="flex flex-col gap-4" delay={0.12}>
        <div>
          <h2 className="text-base font-semibold">Refund Risk Matrix</h2>
          <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
            Applied when a merchant exceeds 15 refunds within a rolling 7-day window.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Refund threshold"
            type="number"
            min="1"
            step="1"
            value={form.refundConfig.threshold}
            onChange={(e) => updateRefundConfig('threshold', e.target.value)}
            error={fieldErrors['refundConfig.threshold']}
          />
          <Input
            label="Refund weight"
            type="number"
            min="0"
            max="100"
            step="1"
            value={form.refundConfig.weight}
            onChange={(e) => updateRefundConfig('weight', e.target.value)}
            error={fieldErrors['refundConfig.weight']}
          />
        </div>
      </GlassCard>

      <GlassCard className="flex flex-col gap-4" delay={0.15}>
        <div>
          <h2 className="text-base font-semibold">Risk Tier Boundaries</h2>
          <p className="text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
            LOW is 0–Low max, MEDIUM is (Low max + 1)–Medium max, HIGH is (Medium max + 1)–100. HIGH always ends at
            100 — there's no separate upper-bound field.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Low max"
            type="number"
            min="1"
            max="99"
            step="1"
            value={form.tierBoundaries.lowMax}
            onChange={(e) => updateTierBoundary('lowMax', e.target.value)}
            error={fieldErrors['tierBoundaries.lowMax']}
          />
          <Input
            label="Medium max"
            type="number"
            min="2"
            max="99"
            step="1"
            value={form.tierBoundaries.mediumMax}
            onChange={(e) => updateTierBoundary('mediumMax', e.target.value)}
            error={fieldErrors['tierBoundaries.mediumMax']}
          />
        </div>
        <div className="flex flex-wrap gap-4">
          <span className="flex items-center gap-2 text-sm">
            <StatusBadge value="LOW" />
            <span className="text-ink-secondary-light dark:text-ink-secondary-dark">{preview.low}</span>
          </span>
          <span className="flex items-center gap-2 text-sm">
            <StatusBadge value="MEDIUM" />
            <span className="text-ink-secondary-light dark:text-ink-secondary-dark">{preview.medium}</span>
          </span>
          <span className="flex items-center gap-2 text-sm">
            <StatusBadge value="HIGH" />
            <span className="text-ink-secondary-light dark:text-ink-secondary-dark">{preview.high}</span>
          </span>
        </div>
      </GlassCard>

      <div className="flex flex-col gap-3">
        {saveError && (
          <p role="alert" className="text-sm text-accent-alert">
            {saveError}
          </p>
        )}
        {saved && !saveError && (
          <p role="status" className="text-sm text-accent-liquid">
            Saved — these weights are now live and will apply to the next transaction capture and onboarding
            baseline score. Already-settled transactions are never recalculated.
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
            Saving takes effect immediately for new activity — it never rewrites past transactions.
          </p>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={handleRevert} disabled={submitting}>
              Revert to Defaults
            </Button>
            <Button onClick={handleSave} disabled={submitting || hasClientErrors} loading={submitting}>
              Save Changes
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
