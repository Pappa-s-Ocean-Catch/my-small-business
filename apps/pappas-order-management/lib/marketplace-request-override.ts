import type { MarketplaceTransport } from '@my-small-business/marketplace';

type Request = Parameters<MarketplaceTransport>[0];

/** Only local development destinations can receive the explicit credential-bearing dump. */
export function overrideDoorDashOrderDetailRequest(request: Request, override: unknown, development: boolean): Request {
  if (!development || typeof override !== 'string' || !override.trim()) return request;
  const original = new URL(request.url);
  if (original.origin !== 'https://merchant-portal.doordash.com' || original.pathname !== '/merchant-analytics-service/api/v1/orders_details/') return request;
  const target = new URL(override.trim());
  const host = target.hostname;
  const octets = host.split('.').map(Number);
  const privateHost = host === 'localhost' || host === '[::1]'
    || (octets.length === 4 && octets.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)
      && (octets[0] === 127 || octets[0] === 10 || (octets[0] === 192 && octets[1] === 168) || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)));
  if (!['http:', 'https:'].includes(target.protocol) || !privateHost || target.username || target.password) {
    throw new Error('OVERRIDE_DD_ORDER_DETAIL_URL must be a local HTTP(S) request-dump URL');
  }
  return { ...request, url: target.toString() };
}
