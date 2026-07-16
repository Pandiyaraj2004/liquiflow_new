import { useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import GlassCard from '../../components/common/GlassCard.jsx';
import CurrencyDisplay, { formatCurrency } from '../../components/common/CurrencyDisplay.jsx';
import Button from '../../components/common/Button.jsx';
import { RISK_TIERS, calculateIllustrativeSplit } from '../../utils/riskTiers.js';
import { tokens } from '../../styles/tokens.js';

const MIN_AMOUNT = 10000;
const MAX_AMOUNT = 500000;

export default function LandingPage() {
  const [amount, setAmount] = useState(100000);

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-16 px-4 py-16 sm:px-6">
      <section className="flex flex-col items-center gap-4 text-center">
        <motion.h1
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="text-xl font-semibold"
        >
          Post-authorization treasury, split by risk in real time.
        </motion.h1>
        <motion.p
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.1 }}
          className="max-w-2xl text-base text-ink-secondary-light dark:text-ink-secondary-dark"
        >
          LiquiFlow scores every captured transaction and instantly routes funds between an
          available Liquid Pool and a time-locked Reserve Vault — automatically, per transaction.
        </motion.p>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
          <Link to="/get-started">
            <Button size="lg">Get Started</Button>
          </Link>
          <a href="#api-documentation">
            <Button size="lg" variant="secondary">
              Explore Documentation
            </Button>
          </a>
        </div>
      </section>

      <section>
        <GlassCard tint="liquid" className="mx-auto max-w-2xl">
          <h2 className="text-base font-semibold">See how a transaction would split</h2>
          <p className="mt-1 text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
            Drag to any capture amount — this is illustrative only, computed entirely in your
            browser from LiquiFlow's published tier table. No data leaves this page.
          </p>

          <div className="mt-6">
            <input
              type="range"
              min={MIN_AMOUNT}
              max={MAX_AMOUNT}
              step={1000}
              value={amount}
              onChange={(e) => setAmount(Number(e.target.value))}
              className="w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-liquid/50"
              style={{ accentColor: tokens.accent.liquid }}
              aria-label="Simulated capture amount"
              aria-valuetext={formatCurrency(amount, 'USD')}
            />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted-light dark:text-ink-muted-dark">
              <span>$10,000</span>
              <CurrencyDisplay value={amount} animate={false} className="text-base" />
              <span>$500,000</span>
            </div>
          </div>

          <div className="mt-6 flex flex-col gap-3" aria-live="polite">
            {RISK_TIERS.map((tier) => {
              const split = calculateIllustrativeSplit(amount, tier);
              return (
                <div
                  key={tier.id}
                  className="flex flex-col gap-3 rounded-2xl border border-black/5 bg-black/[0.02] px-4 py-3 sm:flex-row sm:items-center sm:justify-between dark:border-white/5 dark:bg-white/[0.02]"
                >
                  <div>
                    <p className="text-sm font-medium">{tier.label}</p>
                    <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">Hold: {tier.holdDuration}</p>
                  </div>
                  <div className="flex gap-4 sm:text-right">
                    <div>
                      <p className="text-xs font-medium text-accent-onlight-liquid dark:text-accent-liquid">Liquid now</p>
                      <CurrencyDisplay value={split.liquidAllocation} animate={false} />
                    </div>
                    <div>
                      <p className="text-xs font-medium text-accent-onlight-reserve dark:text-accent-reserve">Reserve</p>
                      <CurrencyDisplay value={split.reserveAllocation} animate={false} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </GlassCard>
      </section>

      <section className="grid gap-6 sm:grid-cols-3">
        <GlassCard tint="liquid" inView>
          <h3 className="text-sm font-semibold text-accent-onlight-liquid dark:text-accent-liquid">Instant Liquidity</h3>
          <p className="mt-2 text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
            Low-risk captures release the vast majority of funds immediately — no manual payout requests.
          </p>
        </GlassCard>
        <GlassCard tint="reserve" inView delay={0.08}>
          <h3 className="text-sm font-semibold text-accent-onlight-reserve dark:text-accent-reserve">Automatic Reserve Vaulting</h3>
          <p className="mt-2 text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
            Higher-risk captures hold back a larger share in a time-locked vault, released
            automatically at maturity.
          </p>
        </GlassCard>
        <GlassCard tint="alert" inView delay={0.16}>
          <h3 className="text-sm font-semibold text-accent-onlight-alert dark:text-accent-alert">Real-Time Risk Scoring</h3>
          <p className="mt-2 text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
            Every transaction is scored on industry, geography, and card velocity before funds move.
          </p>
        </GlassCard>
      </section>

      <section id="api-documentation" className="scroll-mt-20">
        <GlassCard className="mx-auto max-w-3xl">
          <h2 className="text-base font-semibold">API at a glance</h2>
          <p className="mt-1 text-sm text-ink-secondary-light dark:text-ink-secondary-dark">
            A stateless REST API under <code className="rounded bg-black/[0.04] px-1 py-0.5 font-mono text-xs dark:bg-white/[0.06]">/api</code>. Full endpoint-by-endpoint
            reference lives in the repository's <code className="rounded bg-black/[0.04] px-1 py-0.5 font-mono text-xs dark:bg-white/[0.06]">API_DOCUMENTATION.md</code>.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-black/5 bg-black/[0.02] px-4 py-3 dark:border-white/5 dark:bg-white/[0.02]">
              <p className="text-sm font-medium">Merchant authentication</p>
              <p className="mt-1 text-xs text-ink-muted-light dark:text-ink-muted-dark">
                Firebase Authentication (email/password + Google) — every API request carries a bearer ID token.
              </p>
            </div>
            <div className="rounded-2xl border border-black/5 bg-black/[0.02] px-4 py-3 dark:border-white/5 dark:bg-white/[0.02]">
              <p className="text-sm font-medium">Admin authentication</p>
              <p className="mt-1 text-xs text-ink-muted-light dark:text-ink-muted-dark">
                A single operator credential pair, entirely separate from merchant auth, issuing a signed JWT.
              </p>
            </div>
            <div className="rounded-2xl border border-black/5 bg-black/[0.02] px-4 py-3 dark:border-white/5 dark:bg-white/[0.02]">
              <p className="text-sm font-medium">Append-only ledger</p>
              <p className="mt-1 text-xs text-ink-muted-light dark:text-ink-muted-dark">
                Transactions, reserve capsules, and audit logs are never updated or deleted — only ever appended.
              </p>
            </div>
            <div className="rounded-2xl border border-black/5 bg-black/[0.02] px-4 py-3 dark:border-white/5 dark:bg-white/[0.02]">
              <p className="text-sm font-medium">Developer Sandbox</p>
              <p className="mt-1 text-xs text-ink-muted-light dark:text-ink-muted-dark">
                Simulated transaction capture against the real risk engine and settlement pipeline — no live gateway required.
              </p>
            </div>
          </div>
        </GlassCard>
      </section>

      <footer className="flex flex-col items-center gap-2 border-t border-black/10 pt-8 text-center text-xs text-ink-muted-light dark:border-white/10 dark:text-ink-muted-dark">
        <p>LiquiFlow — post-authorization treasury middleware.</p>
        <p>React · Express · Cloud Firestore · Google Gemini</p>
      </footer>
    </div>
  );
}
