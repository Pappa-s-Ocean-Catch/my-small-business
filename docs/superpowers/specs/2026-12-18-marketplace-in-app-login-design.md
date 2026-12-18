# Marketplace in-app login and session sync

Approved direction: retain the independent Chrome extension and add login/session sync inside the POS app.

Add a login action to the existing Marketplace connection editor. A full-screen native WebView opens the selected merchant portal; the user completes login and selects the outlet, then explicitly saves. Read cookies from the native WebView cookie store, including HttpOnly cookies. Observe only marketplace API requests to capture DoorDash dd-att-key and store/business IDs. Preserve manual connection editing as fallback.

Use bearer authentication with a server-verified admin role on the new provider session-sync API. Marketplace sign-in and manual credential replacement/deletion are admin-only; staff retain connection-status reads and order fetching. Hide connection controls until admin permissions are resolved, and revoke access when the signed-in account changes. Validate the candidate session against active orders and this week’s history, then fetch a representative order detail when either list has an order, before encrypted persistence. Reject malformed responses and provider error payloads even when HTTP status is 200. Valid empty lists are allowed, with no detail probe possible. Preserve existing provider configuration; invalidate the app session cache after success. Do not embed the extension secret, persist login passwords, log captured sessions, or modify extension behavior. Cookie and request capture is confined to provider origins/API paths. Missing native modules, login failures, cancellation and rejected validation leave the saved connection unchanged.

Approaches: use native WebView plus cookie manager (chosen; dependencies already present), external system browser (cannot directly collect that browser's cookies), or replace the extension (declined). Embedded provider login/key capture must be verified on Android and iOS devices; provider challenges may require the extension/manual fallback. Existing iOS direct-fetch issue remains separate.


## Review and refresh of restored sessions

An admin can review a native browser session even when login was restored automatically. Review reads cookies from the provider cookie store and shows editable cookies, DD key and store/business IDs. Background portal requests update capture metadata only; they never overwrite reviewed edits. Capture again explicitly replaces the review with the latest browser values. Validate and sync submits exactly the displayed draft and preserves it on failure. The browser stays mounted while reviewing.

DoorDash keys are opaque raw strings in provider_config; only cookies are encrypted by this application. Do not decode, re-encode or alter key case. Disable keyboard correction/capitalization/autofill for credential fields and avoid background editor resets. Connection controls wait for saved credential status to load. Manual credential POST uses the same admin-only validation-before-save path as in-app sync.
