import { NextResponse } from 'next/server';
import { authenticateStaffApiRequest } from '@/lib/staff-api-auth';
import { getShipdayManagementClient } from '../../../../../../../../../../libs/shipday/management';
import type { DeliveryQuoteOption } from '../../../../../../../../../../libs/types/delivery-management';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const auth = await authenticateStaffApiRequest(request);
  if ('error' in auth) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  }

  try {
    const body = (await request.json()) as { quote?: DeliveryQuoteOption; reference?: string };
    const quote = body?.quote;
    if (!quote || !quote.provider?.trim()) {
      return NextResponse.json({ success: false, error: 'Missing selected delivery quote' }, { status: 400 });
    }
    if (quote.error) {
      return NextResponse.json(
        { success: false, error: quote.errorMessage || 'Selected delivery quote is unavailable' },
        { status: 400 },
      );
    }

    const client = getShipdayManagementClient();
    const assignResult = await client.assignDelivery(params.id, quote);
    const trackingUrl =
      typeof assignResult?.trackingUrl === 'string' && assignResult.trackingUrl.trim()
        ? assignResult.trackingUrl.trim()
        : typeof assignResult?.trackingLink === 'string' && assignResult.trackingLink.trim()
          ? assignResult.trackingLink.trim()
          : null;

    // Best-effort sync back to any linked local POS order
    const orderPatch: Record<string, unknown> = {
      delivery_partner_name: quote.provider.trim(),
      delivery_status: 'assigned',
    };
    if (trackingUrl) {
      orderPatch.delivery_tracking_url = trackingUrl;
    }

    await auth.supabase
      .from('orders')
      .update(orderPatch)
      .eq('delivery_provider_id', params.id);

    return NextResponse.json({
      success: true,
      data: {
        shipdayOrderId: params.id,
        provider: quote.provider.trim(),
        trackingUrl,
        raw: assignResult,
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to assign delivery driver' },
      { status: 500 },
    );
  }
}
