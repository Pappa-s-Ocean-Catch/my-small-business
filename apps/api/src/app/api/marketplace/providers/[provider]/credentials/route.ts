import { POST as syncSession } from '../session-sync/route';
import { getMarketplaceAdminAccessError } from '@/lib/marketplace-admin-access';
import { NextResponse } from 'next/server';
import {
  authenticateMarketplaceRequest,
  deleteMarketplaceCookies,
  getMarketplaceCredentialStatus,
  parseMarketplaceProvider,
} from '@/lib/marketplace-credentials';

type RouteContext = {
  params: Promise<{ provider: string }>;
};

export async function GET(request: Request, context: RouteContext) {
  try {
    const auth = await authenticateMarketplaceRequest(request);
    if ('error' in auth) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const { provider: rawProvider } = await context.params;
    const provider = parseMarketplaceProvider(rawProvider);
    if (!provider) {
      return NextResponse.json({ success: false, error: 'Unsupported marketplace provider' }, { status: 400 });
    }

    const status = await getMarketplaceCredentialStatus(provider);
    if (provider === 'doordash' && process.env.NODE_ENV === 'development') {
      console.info('[marketplace-doordash] LOCAL DEBUG credentials API response', JSON.stringify({
        updatedAt: status.updatedAt,
        ddAttKey: status.providerConfig.ddAttKey ?? null,
      }));
    }
    return NextResponse.json({ success: true, data: status }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Unexpected error' },
      { status: 500 }
    );
  }
}

// Manual connection edits use the same validation-before-save path as browser sync.
export async function POST(request: Request, context: RouteContext) {
  return syncSession(request, context);
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const auth = await authenticateMarketplaceRequest(request);
    if ('error' in auth) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const forbidden = getMarketplaceAdminAccessError(auth.profile.role_slug);
    if (forbidden) return NextResponse.json({ success: false, error: forbidden.error }, { status: forbidden.status });

    const { provider: rawProvider } = await context.params;
    const provider = parseMarketplaceProvider(rawProvider);
    if (!provider) {
      return NextResponse.json({ success: false, error: 'Unsupported marketplace provider' }, { status: 400 });
    }

    await deleteMarketplaceCookies(provider);
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Unexpected error' },
      { status: 500 }
    );
  }
}
