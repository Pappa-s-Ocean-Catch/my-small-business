/** Credential writes are privileged; order fetching remains available to staff. */
export function getMarketplaceAdminAccessError(role: unknown) {
  return role === 'admin' ? null : {
    error: 'Forbidden - Admin access is required to manage marketplace connections',
    status: 403 as const,
  };
}
