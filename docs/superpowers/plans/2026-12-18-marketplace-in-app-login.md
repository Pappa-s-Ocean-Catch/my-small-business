# Marketplace In-App Login Implementation Plan

> **For agentic workers:** Execute task-by-task using superpowers:executing-plans.

**Goal:** Login to merchant portals in the POS app and validate/save sessions without changing the Chrome extension.
**Architecture:** Native WebView and cookie-manager capture cookies and DoorDash request metadata. A staff-authenticated provider endpoint validates candidate credentials using the shared marketplace client before encrypted persistence.
**Tech Stack:** React Native, react-native-webview 13.15.0, existing cookie manager, Next.js API, Node tests.
**Spec:** docs/superpowers/specs/2026-12-18-marketplace-in-app-login-design.md

## Global Constraints
- Preserve independent extension flow and existing manual editor.
- Never save credentials before provider validation succeeds or log captured credentials.
- Use existing staff authentication, encryption and cache invalidation.

## Review Focus
- Forged messages from non-provider origins must not capture metadata.
- Invalid/oversized cookie payloads must not replace existing credentials.
- Validation failures and cancellation must preserve the existing connection.
- Missing WebView/cookie native modules must show actionable feedback.
- Capture must be reset between login attempts/providers.

### Task 1: Validated session sync
Files: apps/api/src/lib/marketplace-app-session-sync.ts and test; apps/api/src/app/api/marketplace/providers/[provider]/session-sync/route.ts.
- [x] Test malformed payloads, config merging, rejected validation with no save, successful save.
- [x] Implement pure payload/orchestration helper and authenticated API using shared active client.
- [x] Run focused tests and API type check.

### Task 2: Capture and login modal
Files: apps/pappas-order-management/lib/marketplace-login.ts and test; components/MarketplaceLoginModal.tsx; lib/marketplace.ts.
- [x] Test origin/path checks, header extraction, cookie prerequisites and bounded capture.
- [x] Implement early fetch/XHR observation and native cookie extraction, explicit Save session and cancel/reload controls.
- [x] Add authenticated sync helper with cache invalidation and actionable errors.

### Task 3: Connect editor and verify
Files: apps/pappas-order-management/app/(drawer)/marketplace.tsx.
- [x] Add login button and wire success to connection state and list refresh; preserve manual input.
- [x] Run focused tests, app/API type checks and diff review.
- [x] Document remaining native login verification.

## Verification record

- 11 focused tests pass after strict standalone TypeScript compilation: payload parsing, approved config merge, validation-before-save, provider origin/path filtering, cookie prerequisites, fetch/XHR preservation and iOS/Android modal transitions.
- Shared marketplace regression suite: 30/30 pass. Independent extension suite: 4/4 pass.
- API full TypeScript check passes.
- Standard app type check is blocked by existing implicit minimatch types; with explicit node/react/react-native types, errors are confined to existing ReceiptQrCode, CallerIdListenerProvider and caller-id-listener code. No errors reported in this feature's files.
- Independent review found the iOS modal handoff issue. Fixed with dismissal coordination and two regression tests (missing helper RED, implemented GREEN).
- Live DoorDash/Uber login, native cookie extraction and portal key capture still require Android/iOS device testing. No external merchant accounts were used for automated tests.

## Device verification

Open Marketplace > Connect provider > Log in and sync. Finish provider login, select the outlet, and for DoorDash open Orders; tap Save session. A rejected candidate must leave the old DB connection intact. Cancel must return to the connection editor. If the installed binary lacks WebView or cookie-manager support, rebuild it. Disable the earlier development cookie override before verifying a newly saved session with local fetch mode. The existing iOS local DoorDash fetch investigation is separate from this login feature.

## Strengthened save validation

In-app sync now uses the submitted session for active orders, this week’s history and a representative detail request (when orders exist). Provider error payloads, malformed list/detail data, HTML login pages, transport errors and HTTP failures block persistence. Added eight shared-client tests (38 total pass) and an API save-gate integration test (5 total pass) verifying no save at each failure stage. A valid empty account can save after both list requests succeed; details cannot be checked without an order.

## Admin-only marketplace sign-in

Connection controls and the login modal are gated by a fail-closed admin permission hook, refreshed on auth changes. The API checks the current authenticated profile role before session sync or credential POST/DELETE; staff connection status/order fetching remain available. Four API authorization tests and three app permission-hook tests pass, including direct staff API calls and account changes. API type check passes; app type check remains limited to the same unrelated existing errors.

## Restored-session review and opaque key preservation

Implemented browser > editable review > validate and sync, with explicit repeat capture and no automatic syncing. Reviewed edits stay frozen while portal requests continue. Manual connection POST now shares the same validated, admin-only sync handler. Exact cookie encryption / opaque DD key save-load-resave behavior is covered by a storage roundtrip test. Credential inputs disable keyboard transformation; settings initialize once per open and cannot open before saved status loads.

Verification: 14 app login/permission/review tests, 6 API permission/roundtrip tests and 6 save-validation tests pass. App test TypeScript compilation and full API type check pass. Full app type check still reports only the existing unrelated receipt QR/caller ID errors. Independent review's early-open empty editor issue was addressed by disabling connection entry during status loading. Native portal login/session restoration, cookie extraction and keyboard layout still require device verification.
