# DoorDash request dump service

The local service logs the headers and body actually received from the app as JSON lines, then forwards the request to the fixed DoorDash order-detail endpoint. It is not an arbitrary URL proxy. Raw Cookie and dd-att-key values are intentionally included for this diagnostic; keep these logs private and remove the override after testing.

## Start

`pnpm dev:all` starts the service alongside the apps and existing API proxy. `pnpm dev:api:proxy` also includes it. To run only the dump service, use `pnpm dev:request-dump` instead. Default address: `http://127.0.0.1:3011`.

## Android emulator

Add to `apps/pappas-order-management/.env`:

```dotenv
OVERRIDE_DD_ORDER_DETAIL_URL=http://10.0.2.2:3011/doordash/order-detail
```

Restart Expo and reload the app after changing the variable. Select **Local** marketplace fetch mode and open a DoorDash order. Only DoorDash detail requests are redirected; list/history requests and Uber requests keep their original destinations. Production app builds ignore this override.

For an iOS simulator use `http://127.0.0.1:3011/doordash/order-detail`.

## Physical Android device

Set `REQUEST_DUMP_HOST=0.0.0.0` in the repository-root `.env` or the service shell environment. Restart the service and set the app override to your Mac's private LAN IPv4 address, for example `http://192.168.1.20:3011/doordash/order-detail`. The device and Mac must be able to reach each other on the local network. Android debug builds already allow cleartext HTTP.

The app accepts only localhost/private IPv4 destinations for the override. The default loopback binding does not expose credential dumps on the LAN.

## Reading the logs

Find an event with `service: "request-dump"` and `event: "request"`. It contains:

- `headers` and `rawHeaders`: received header values and original header name/value pairs.
- `body` and `bodyText`: parsed JSON and exact UTF-8 body text.
- `received.cookie`, `received.ddAttKey`, byte lengths and cookie names: quick missing/empty checks.
- `requestId`: correlates the dump with its response event and `x-request-dump-id` response header.

The response event records upstream status, content type, request ID and Cloudflare ray. The upstream body is returned to the app without dumping customer order data to the console. Redirects are not followed. Hop-by-hop request headers are stripped and Host is generated for DoorDash; credentials and the remaining application headers are forwarded as received.

Android continues to seed and use its native cookie store. Seeded cookies use the override URL's scheme (HTTP dump cookies are not marked Secure); the original HTTPS DoorDash requests remain Secure. This avoids an artificial missing-cookie result caused solely by redirecting HTTPS cookies to an HTTP dump URL.

Forwarding from Node uses a different network stack than direct Android-to-DoorDash requests. Use the dump to establish which headers/body reach the service; a proxy success alone does not establish that the direct request will succeed.

## Options

- `REQUEST_DUMP_PORT=3011`: service port.
- `REQUEST_DUMP_HOST=127.0.0.1`: loopback default; use `0.0.0.0` only for a device on your LAN.
- `REQUEST_DUMP_LOG_FILE=logs/request-dump.jsonl`: append-only JSON-lines file, enabled by default. Set `off` for console only.
- `REQUEST_DUMP_FORWARD=false`: capture only, without calling DoorDash. The response is a receipt summary, not order details, so the app will display an invalid-detail error in this mode.
- `GET /health`: service readiness check.

Events are appended to `logs/request-dump.jsonl` by default as well as printed to the terminal. The existing `logs/` git-ignore rule excludes this file, and new log files are created with owner-only permissions (0600). The startup event prints its absolute path. Inspect it with `tail -f logs/request-dump.jsonl`; delete it after testing because it contains live credentials. Avoid choosing a tracked path when overriding `REQUEST_DUMP_LOG_FILE`. Remove `OVERRIDE_DD_ORDER_DETAIL_URL` and restart Expo to return to direct requests.
