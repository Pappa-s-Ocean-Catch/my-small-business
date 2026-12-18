import { getMarketplaceAdminAccessError } from '@/lib/marketplace-admin-access';
import { NextResponse } from 'next/server';
import { validateMarketplaceSession } from '@my-small-business/marketplace';
import { authenticateMarketplaceRequest, getMarketplaceCredentialStatus, parseMarketplaceProvider, saveMarketplaceCookies } from '@/lib/marketplace-credentials';
import { parseAppSession, syncAppSession } from '@/lib/marketplace-app-session-sync';

type Context = { params: Promise<{ provider: string }> };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request: Request, context: Context) {
  try {
    const auth = await authenticateMarketplaceRequest(request);
    if ('error' in auth) return reply({ success: false, error: auth.error }, auth.status);
    const forbidden = getMarketplaceAdminAccessError(auth.profile.role_slug);
    if (forbidden) return reply({ success: false, error: forbidden.error }, forbidden.status);
    const provider = parseMarketplaceProvider((await context.params).provider);
    if (!provider) return reply({ success: false, error: 'Unsupported marketplace provider' }, 400);
    const raw = await request.text();
    if (Buffer.byteLength(raw, 'utf8') > 96 * 1024) return reply({ success: false, error: 'Session payload is too large' }, 413);
    const existing = await getMarketplaceCredentialStatus(provider);
    let session;
    try {
      session = parseAppSession(JSON.parse(raw), existing.providerConfig);
    } catch {
      return reply({ success: false, error: 'Invalid session cookies or store configuration' }, 400);
    }
    const status = await syncAppSession(session, {
      validate: async (candidate) => {
        try {
          await validateMarketplaceSession({ provider, ...candidate, updatedAt: null },
            ({ url, init }) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }));
        } catch {
          throw new Error('SESSION_VALIDATION_FAILED');
        }
      },
      save: (candidate) => saveMarketplaceCookies({ provider, ...candidate, configuredBy: auth.profile.id }),
    });
    return reply({ success: true, data: status });
  } catch (error) {
    if (error instanceof Error && error.message === 'SESSION_VALIDATION_FAILED') {
      return reply({ success: false, error: 'Could not fetch marketplace orders/history/details with this session. Existing credentials were not changed. Finish signing in and select your store, then retry. For DoorDash, open Orders to capture the current DD key.' }, 422);
    }
    return reply({ success: false, error: 'Could not save marketplace session. Please retry.' }, 500);
  }
}
