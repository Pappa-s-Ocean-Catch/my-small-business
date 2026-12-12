import { NextResponse } from 'next/server';
import { authenticateStaffApiRequest } from '@/lib/staff-api-auth';
import { getShipdayManagementClient } from '../../../../../../../../../../libs/shipday/management';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const auth = await authenticateStaffApiRequest(request);
  if ('error' in auth) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  }

  try {
    const client = getShipdayManagementClient();
    const quotes = await client.getEstimates(params.id);
    return NextResponse.json({ success: true, data: { quotes } });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to fetch delivery estimates' },
      { status: 500 },
    );
  }
}
