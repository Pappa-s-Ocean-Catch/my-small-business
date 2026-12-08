'use server';

import { createServiceRoleClient } from '@my-small-business/supabase/server';
import { toCustomerProfileMergeResult } from './customer-profile-linking-result';
import { normalizeAuPhone } from '@/lib/phone-auth';

export async function mergeExistingCustomerProfileIntoAuthUser(input: {
  userId: string;
  email?: string | null;
  phone?: string | null;
  fullName?: string | null;
}): Promise<{ success: boolean; error?: string; mergedProfileId?: string | null }> {
  try {
    const supabase = await createServiceRoleClient();
    const normalizedEmail = input.email?.trim().toLowerCase() || null;
    const normalizedPhone = input.phone?.trim() ? normalizeAuPhone(input.phone) : null;

    const { data, error } = await supabase.rpc('merge_customer_profile_into_auth_user', {
      p_user_id: input.userId,
      p_email: normalizedEmail,
      p_phone: normalizedPhone,
      p_full_name: input.fullName?.trim() || null,
    });

    return toCustomerProfileMergeResult(data, error);
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to merge customer profile',
    };
  }
}
