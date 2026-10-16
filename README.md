# LiquiFlow

> A treasury demonstration that models how captured payments become available balances and reserves.

**React · Node.js · Express · Firebase · Jest**

## At a glance

- Risk-based allocation between a liquid pool and a reserve vault.
- Merchant and admin workflows for refunds, disputes, maturity, and settlements.
- Service-layer tests and detailed architecture documentation.

## Explore the implementation

| Start here | What to inspect |
| --- | --- |
| [backend/src/services](backend/src/services) | Business logic |
| [backend/src/routes](backend/src/routes) | API and route tests |
| [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md) | System design |
| [PAYMENT_FLOW.md](PAYMENT_FLOW.md) | Payment lifecycle |

---

## Detailed guide

**Post-authorization treasury middleware for payment platforms** — a full-stack FinTech demonstration app that sits *behind* a payment gateway, scores every captured transaction for risk in real time, and splits the funds between an instantly available **Liquid Pool** and a time-locked **Reserve Vault** that matures automatically.

LiquiFlow does **not** process cards. It models what happens *after* a capture event arrives: risk scoring, liquidity splitting, reserve maturation, refunds, chargebacks with clawback, settlement payouts, and the full merchant/admin operational surface around all of it.

---

## Table of Contents

1. [Features](#features)
2. [Architecture](#architecture)
3. [Folder Structure](#folder-structure)
4. [Prerequisites](#prerequisites)
5. [Firebase Setup](#firebase-setup)
6. [Environment Variables](#environment-variables)
7. [Installation & Running](#installation--running)
8. [Test Accounts](#test-accounts)
9. [Core Business Rules](#core-business-rules)
10. [API Documentation](#api-documentation)
11. [Security](#security)
12. [Testing](#testing)
13. [Deployment](#deployment)
14. [Troubleshooting](#troubleshooting)
15. [Future Improvements](#future-improvements)

---

## Features

### Merchant workspace (13 views)

| View | What it does |
| --- | --- |
| **Core Command Dashboard** | Live liquid/reserve balances, daily trend chart, CSV/PDF export, capital-extraction requests |
| **Merchant Profile** | Full editable profile: photo upload, business/owner details, GST, address, risk score & tier, reserve %, settlement days, completion %, logout |
| **Settlement Ledger** | Full transaction history with date/status/risk-range filters, receipt hashes, CSV export, pagination |
| **Transaction Sandbox** | Simulate gateway capture events against the *real* risk engine — geo mismatch, high-risk region, and card-velocity triggers all live, with idempotent-replay support |
| **Maturity Vault Interface** | Live (Firestore `onSnapshot`) reserve capsules with animated countdown timers; capsules release automatically at maturity |
| **Risk Profile Monitor** | Current tier, onboarding baseline score, and the full scoring rulebook |
| **Analytics** | Volume by day, risk-tier breakdown, status breakdown, 7-day projection |
| **Refund Lifecycle Hub** | Search captured transactions and execute refunds (server-validated against available liquid) |
| **Notifications** | Live feed of admin actions affecting the account (refund decisions, ticket replies, etc.) |
| **Linked Funding Settings** | Payout bank / gateway metadata |
| **API Keys & Webhooks** | Register HMAC-signed webhook subscriptions (one-time signing secret, Stripe-style) |
| **System Health Status** | Live backend liveness polling |
| **Support Desk** | Ticket threads with live message updates |

### Admin console (13 views)

| View | What it does |
| --- | --- |
| **Global Systems Master** | Platform-wide KPIs, live system maintenance check (Firestore ping + on-demand vault sweep), CSV condition report export |
| **Admin Profile** | Photo, identity, role, last login (from audit log), system version, logout |
| **Merchant Directory Console** | Search/filter all merchants, suspend/reactivate accounts |
| **Risk Matrix Configurator** | Tune the live scoring weights (industry/geo/velocity) and tier boundaries — changes apply to the next capture immediately |
| **Tiering Allocation Control** | Pin any merchant to a fixed tier override (or clear back to computed) |
| **Refund Queue** | Approve (moves real funds) or deny (audit-logged + merchant notified) refunds |
| **Settlement Engine** | Preview payable balances and run full or selective payout batches |
| **Chargeback Dispute Simulator** | Log disputes with the spec's clawback order: reserve first, then liquid (negative allowed) |
| **Support Escalation Desk** | Cross-merchant ticket triage, replies, and resolution — all of which notify the merchant |
| **Audit Trail Explorer** | Append-only admin action log with filters and CSV export |
| **Analytics** | Cross-tenant tier/industry breakdowns with honest estimate labeling |
| **Webhook Dispatch Registry** | Platform-wide view of every webhook subscription (secrets always masked) |
| **Platform Settings** | Platform fee %, default maturity days, and a maintenance-mode kill switch that blocks all capture endpoints with HTTP 503 |

### Cross-cutting

- **AI Copilot** (merchant + admin) — Gemini-powered chat drawer grounded in live account/platform data
- **Dark/Light theme**, responsive layouts, skeleton loading states, empty states, error boundaries, animated transitions (Framer Motion)
- **Signed webhooks** — `X-LiquiFlow-Signature: sha256=<hex>` (HMAC-SHA256) fired off the critical path for `transaction.captured`, `transaction.refunded`, `vault.capsule_matured`, `chargeback.received`

---

## Architecture

```
┌─────────────────────┐        ┌──────────────────────────┐
│  React 18 + Vite    │  REST  │  Express (backend/)      │
│  Tailwind + Framer  │───────▶│  routes → services       │
│  (src/)             │        │  (thin routes, fat svc)  │
└──────────┬──────────┘        └───────────┬──────────────┘
           │ Firebase Auth (merchants)     │ firebase-admin
           │ Firestore onSnapshot          │ (service account)
           ▼ (live reads only)             ▼
┌─────────────────────────────────────────────────────────┐
│                    Cloud Firestore                      │
│  /merchants /merchant_balances /transactions            │
│  /reserve_vault /tickets /notifications                 │
│  /system_audit_logs /system_configuration               │
│  /webhook_subscriptions /card_velocity_log              │
└─────────────────────────────────────────────────────────┘
```

- **Merchant auth**: Firebase Authentication (email/password + Google). The backend verifies Firebase ID tokens on every request.
- **Admin auth**: completely separate path — hardcoded credential check against env vars issuing a short-lived JWT. Never merged with Firebase (spec invariant).
- **Writes** go exclusively through the backend (Firestore rules deny all client writes). The frontend reads live collections directly only where real-time UX matters (vault countdowns, ticket threads, notifications).
- **Background work**: a 60-second vault-maturity scheduler with a Firestore lease-based distributed lock (safe across multiple backend instances).

Deeper reading: [`SYSTEM_ARCHITECTURE.md`](SYSTEM_ARCHITECTURE.md), [`PAYMENT_FLOW.md`](PAYMENT_FLOW.md), [`PROJECT_STRUCTURE.md`](PROJECT_STRUCTURE.md), [`DATABASE_SCHEMA.md`](DATABASE_SCHEMA.md).

## Folder Structure

```
liquiflow/
├── src/                        # React frontend
│   ├── pages/
│   │   ├── public/             # Landing, Get Started, Login, Register, Admin Login
│   │   ├── merchant/           # 13 merchant views + Onboarding Wizard
│   │   └── admin/              # 13 admin views
│   ├── components/common/      # GlassCard, DataTable, Modal, CountdownTimer, …
│   ├── components/ai/          # AI Copilot drawer
│   ├── context/                # AuthContext, ThemeContext
│   ├── hooks/                  # useApiList, useFirestoreCollection, useAsyncAction, …
│   ├── routes/                 # navConfig.js (single source of truth) + router.jsx
│   ├── services/               # apiClient.js (merchant + admin fetch), firebase.js
│   └── utils/                  # currency, time, CSV export
├── backend/
│   └── src/
│       ├── routes/             # thin Express handlers (auth, transactions, vault, …)
│       ├── services/           # ALL business logic, each with a *.test.js
│       ├── middleware/         # requireMerchantAuth / requireAdminAuth
│       └── config/             # env.js, firebaseAdmin.js
├── firebase/
│   ├── firestore.rules         # deny-all-client-writes security rules
│   ├── firestore.indexes.json  # composite index definitions
│   └── storage.rules           # profile-photo storage rules
├── API_DOCUMENTATION.md        # full endpoint contracts
├── DATABASE_SCHEMA.md          # collection/field reference
├── PAYMENT_FLOW.md             # end-to-end money-movement spec
└── DEPLOYMENT_GUIDE.md         # production deployment steps
```

## Prerequisites

- **Node.js ≥ 20** (ES modules + `node --watch` used by the backend dev script)
- **npm ≥ 10**
- A **Firebase project** with Authentication, Cloud Firestore, and (optionally, for profile photos) Storage enabled
- Optional: a **Google AI Studio key** for the AI Copilot

## Firebase Setup

1. Create a project at [console.firebase.google.com](https://console.firebase.google.com).
2. **Authentication** → enable **Email/Password** and **Google** sign-in providers.
3. **Firestore Database** → create in production mode.
4. **Project Settings → General** → register a Web App; copy the config values into the frontend `.env` (see below).
5. **Project Settings → Service Accounts** → *Generate new private key*; copy `client_email` and `private_key` into `backend/.env`.
6. Deploy the security rules and composite indexes:

   ```bash
   cd firebase
   npx firebase-tools deploy --only firestore:rules,firestore:indexes,storage --project <your-project-id>
   ```

   > **Indexes are optional to start.** Every backend query has an automatic in-memory fallback (`backend/src/services/indexFallback.js`) when a composite index is missing, so a fresh clone works immediately; deploying the indexes switches those queries to the efficient indexed path. The one client-side live query (Maturity Vault) is written to need no composite index at all.

### Firestore security rules

`firebase/firestore.rules` implements a strict model — **all client writes are denied**; every mutation goes through the backend with the Admin SDK:

- Merchants can read only their own `/merchants`, `/merchant_balances`, `/transactions`, `/reserve_vault`, `/tickets` (+ messages), and `/notifications` documents.
- `/system_audit_logs`, `/system_configuration`, and `/webhook_subscriptions` are fully server-only.
- Append-only ledger collections are additionally protected by backend logic (see [Core Business Rules](#core-business-rules)).

## Environment Variables

### Frontend (`.env` at repo root — see `.env.example`)

| Variable | Purpose |
| --- | --- |
| `VITE_API_BASE_URL` | Backend base URL, e.g. `http://localhost:4000/api` |
| `VITE_FIREBASE_API_KEY` … `VITE_FIREBASE_APP_ID` | Firebase web app config (Console → Project Settings) |
| `VITE_APP_NAME`, `VITE_APP_ENV` | Display name / environment tag |

### Backend (`backend/.env` — see `backend/.env.example`)

| Variable | Required | Purpose |
| --- | --- | --- |
| `PORT` | no (4000) | API port |
| `CORS_ORIGIN` | no | Allowed frontend origin |
| `FIREBASE_PROJECT_ID` / `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY` | **yes** | Service-account credentials (server throws at startup without them) |
| `FIREBASE_STORAGE_BUCKET` | no | Bucket for profile photos (defaults to `<project>.firebasestorage.app`) |
| `ROOT_ADMIN_ACCESS_ID` / `ROOT_ADMIN_ACCESS_TOKEN` | **yes** | The single admin credential pair (admin login page) |
| `ADMIN_DISPLAY_NAME` / `ADMIN_EMAIL` | no | Cosmetic fields on the Admin Profile page |
| `JWT_SECRET` / `JWT_EXPIRES_IN` | **yes** / no | Admin session JWT signing |
| `GOOGLE_GENERATIVE_AI_API_KEY` / `GEMINI_MODEL` | no | AI Copilot (503s gracefully if unset) |
| `DEFAULT_VAULT_MATURITY_DAYS` | no | Reserve engine default |
| `ENABLE_VAULT_SCHEDULER` | no (true) | 60-second maturity sweep on/off (set false in CI) |

## Installation & Running

```bash
# 1. Install both packages
npm install
npm --prefix backend install

# 2. Configure env files
cp .env.example .env                      # then fill in Firebase web config
cp backend/.env.example backend/.env      # then fill in service account + admin creds

# 3. Start the backend (port 4000)
npm --prefix backend run dev              # node --watch src/server.js

# 4. Start the frontend (port 5173) — separate terminal
npm run dev
```

Open **http://localhost:5173** → Landing Page → *Get Started* → choose **Merchant** (register/login → onboarding wizard → dashboard) or **Admin** (separate charcoal login at `/admin/login`).

## Test Accounts

Pre-seeded accounts used by the end-to-end test pass (left in place intentionally — the Firestore project already contains their transactions, capsules, tickets, notifications, and audit history):

| Role | Credentials | Notes |
| --- | --- | --- |
| **Admin** | Configure your own local credentials | Set `ROOT_ADMIN_ACCESS_ID` and `ROOT_ADMIN_ACCESS_TOKEN` in `backend/.env` |
| **Merchant** | Create a dedicated local test account | Use fictional merchant data in a separate development project |

## Core Business Rules

These invariants (from the LiquiFlow Master Specification, enforced in code) are documented in [`CLAUDE.md`](CLAUDE.md) and `PAYMENT_FLOW.md`:

1. **Append-only ledger** — `/transactions`, `/reserve_vault`, and `/system_audit_logs` documents are never deleted; the only permitted update is a transaction status transition (`CAPTURED → REFUNDED/DISPUTED`).
2. **Atomic balance mutations** — every write touching `/merchant_balances` together with ledger collections runs inside a single Firestore `runTransaction`.
3. **Risk scoring is additive, capped 0–100**: industry weight (GROCERY +0, ELECTRONICS +15, FASHION +10, CLOTHING +8, SUBSCRIPTION_SERVICES +20, TRAVEL +30, ROOM_BOOKING +35, GAMING +25, CRYPTO +40, OTHERS +18) + geo (mismatch +20, high-risk region +15, stacking) + velocity (+35 when a card is reused more than 3× in 60 s) + refund rate (+20 when a merchant has more than 15 refunds in a rolling 7-day window). Weights are admin-tunable live via the Risk Matrix Configurator.
4. **Tier table**: LOW (0–30) → 95/5 split, T+3 days · MEDIUM (31–65) → 85/15, T+5 · HIGH (66–100) → 70/30, T+7.
5. **Refund liquidity check** — a refund exceeding `availableLiquid` is rejected server-side inside the same atomic transaction.
6. **Chargeback clawback order** — reserve first, remainder from liquid, which may legitimately go negative.
7. **Admin isolation** — env-var credential check + JWT, entirely separate from Firebase Auth.
8. **Absolute maturity timestamps** — capsule `releaseDate` is UTC epoch-based; the scheduler polls every 60 s behind a distributed lease lock.
9. **Onboarding gate** — non-`ACTIVE` merchants are blocked from money-moving endpoints server-side, not just hidden in the UI.
10. **Idempotent capture** — the gateway's `idempotencyKey` makes retried captures replay the original result instead of double-processing.

## API Documentation

Full endpoint contracts live in [`API_DOCUMENTATION.md`](API_DOCUMENTATION.md). Summary:

| Area | Endpoints |
| --- | --- |
| Health | `GET /api/health` (includes `maintenanceMode`) |
| Auth/Profile | `GET/PATCH /api/merchants/me`, `POST /api/merchants/me/photo`, onboarding routes |
| Transactions | `POST /api/transactions/capture`, `GET /api/transactions` (filters + pagination), `POST /api/transactions/:id/refund` |
| Vault | `GET /api/vault` |
| Tickets | `GET/POST /api/tickets`, `GET /api/tickets/:id`, `POST /api/tickets/:id/messages`, `PATCH /api/tickets/:id/status` |
| Notifications | `GET /api/notifications`, `PATCH /api/notifications/:id/read` |
| Webhooks | `GET/POST /api/webhooks`, `DELETE /api/webhooks/:id`, `GET /api/webhooks/admin/all` |
| AI | `POST /api/ai/copilot` (merchant or admin grounding) |
| Admin | `POST /api/admin/login`, profile, merchants list/status/tier-override, `GET/PUT /api/admin/risk-config`, refund queue approve/deny, settlement preview/execute-batch, chargebacks, audit-logs, analytics, `GET/PUT /api/admin/settings`, `POST /api/admin/system-check` |

Merchant endpoints require `Authorization: Bearer <Firebase ID token>`; admin endpoints require the JWT from `POST /api/admin/login`.

## Security

- Firebase ID token verification on every merchant request; short-lived JWT for admin.
- Firestore rules deny **all** client writes; server-only collections deny client reads too.
- Server-side password complexity enforcement on registration.
- Admin login attempts (success *and* failure) are audit-logged.
- Webhook payloads signed with per-subscription HMAC-SHA256 secrets shown exactly once at creation.
- Transaction receipts carry a real SHA-256 content hash (`receiptHash`).
- Client-supplied risk fields (`riskScoreCalculated`, `effectiveTier`, …) are ignored on capture — always server-computed.
- Maintenance mode blocks all capture paths platform-wide with HTTP 503.

## Testing

```bash
# Backend: 263 tests across 26 suites (services + routes, fake-Firestore based)
npm --prefix backend test

# Frontend production build check
npm run build
```

The repository has also been verified end-to-end in a real browser against live Firebase: registration → onboarding → capture (all three risk triggers) → vault maturation → refund (merchant + admin approve/deny) → settlement batch → chargeback clawback → tickets/notifications → webhooks → maintenance mode → audit trail.

## Deployment

See [`DEPLOYMENT_GUIDE.md`](DEPLOYMENT_GUIDE.md) for the full walkthrough. Short version:

1. **Frontend**: `npm run build` → deploy `dist/` to any static host (Netlify, Vercel, Firebase Hosting). Set the `VITE_*` env vars at build time and point `VITE_API_BASE_URL` at the deployed API.
2. **Backend**: deploy `backend/` to a Node host (Render, Railway, Cloud Run). Set every required env var; set `CORS_ORIGIN` to the frontend's URL. Multiple instances are safe — the vault scheduler elects a single sweeper via its Firestore lease lock.
3. **Firebase**: deploy rules + indexes (`firebase deploy --only firestore:rules,firestore:indexes,storage`); add your deployed frontend domain to Firebase Auth's authorized domains.

## Troubleshooting

| Symptom | Cause / Fix |
| --- | --- |
| Backend exits at startup with an env error | `FIREBASE_*`, `ROOT_ADMIN_*`, or `JWT_SECRET` missing in `backend/.env` — there are deliberately no insecure defaults |
| "NetworkError when attempting to fetch" on login | Backend isn't running or `VITE_API_BASE_URL` is wrong |
| Console warnings: `[indexFallback] Composite index missing…` | Informational — queries are running via the in-memory fallback. Deploy `firebase/firestore.indexes.json` to silence and speed them up |
| AI Copilot answers with a 503 message | `GOOGLE_GENERATIVE_AI_API_KEY` not set — everything else still works |
| Vault capsules never mature | Check `ENABLE_VAULT_SCHEDULER=true` and backend logs for `[vaultScheduler] sweep complete`. If a *stale external* instance ever wedges the lock, the lock doc ID can be bumped in `backend/src/services/schedulerLock.js` (already at `schedulerLock_v2` for exactly this reason) |
| Captures return 503 | Maintenance mode is on — Admin → Platform Settings |
| Photo upload fails | `FIREBASE_STORAGE_BUCKET` missing/wrong, or Storage not enabled in the Firebase project |
| Admin login always fails | Credentials are checked against `ROOT_ADMIN_ACCESS_ID`/`ROOT_ADMIN_ACCESS_TOKEN` — restart the backend after editing `backend/.env` |

## Future Improvements

- **Refund request queue** — a real `PENDING_APPROVAL` transaction state so merchant refund requests await admin review (today: merchant refunds execute immediately; the admin queue reviews captured transactions directly — flagged in-app).
- **Webhook retry / dead-letter queue** — delivery is currently fire-and-forget with logged failures.
- **Per-admin identities** — the single shared admin credential limits audit attribution to one actor ID.
- **Per-recipient notification read state** for broadcast notifications.
- **Backend aggregation endpoints** for analytics at real data volume (currently client-side over the last 100 transactions).
- **Multi-currency normalization** for cross-tenant admin totals.
- **Rate limiting & request logging** middleware for the public API surface.
- **Code-splitting** the frontend bundle (currently a single ~1.6 MB chunk, fine for a demo).

---

Built by **Pandiyaraj A** · [Portfolio](https://pandiyaraj.netlify.app/) · [GitHub](https://github.com/Pandiyaraj2004) · [LinkedIn](https://www.linkedin.com/in/pandiyaraj-a-mca/)
