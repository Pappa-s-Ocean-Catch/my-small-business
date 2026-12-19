# DoorDash direct native HTTP

DoorDash local mode uses the app-local Expo module `MarketplaceHttp` on Android
and iOS. The shared marketplace client still builds the URL, headers and JSON
body. The module sends those headers directly, including `Cookie` and
`dd-att-key`, without reading or updating a browser/native shared cookie store.

Android uses a dedicated OkHttp client with `CookieJar.NO_COOKIES`. iOS uses an
ephemeral URLSession with cookie handling/storage disabled. Both disable caches
and redirects, have a 30-second timeout, and return HTTP errors unchanged to the
existing admin/staff error UI. Set-Cookie responses are not persisted.

Uber retains the existing transport. Server mode is unchanged. DoorDash's
development order-detail URL override also uses the new transport, so the
request-dump service can inspect its outgoing headers.

## Test on a device

Rebuild and install the native app; restarting Metro or applying an OTA update
does not install this module. From `apps/pappas-order-management` run:

```sh
pnpm exec expo run:android --device
# Or, for iOS (Expo installs the new CocoaPod):
pnpm exec expo run:ios --device
```

Select DoorDash local mode. The console should show
`[marketplace-doordash] Transport` with `transport: native-direct-http`.
Test history and the same order detail on both devices. If the module is absent,
requests fail with a rebuild instruction instead of silently using the previous
cookie-store transport.

For a direct-to-DoorDash comparison, remove the development order-detail URL
override and restart Expo with the updated configuration. A request through the
dump service uses the server's upstream HTTP client and is a separate comparison.

This makes explicit cookie handling consistent with the API server. It does not
make mobile HTTP/TLS implementations or network paths identical to Node.js.
