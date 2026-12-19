import type { MarketplaceTransport } from '@my-small-business/marketplace';

export type NativeMarketplaceHttp = {
  requestAsync(url: string, method: string, headers: Record<string, string>, body: string | null): Promise<{
    status: number; url: string; headers: Record<string, string>; body: string;
  }>;
};

export function createMarketplaceDirectHttpTransport(getNative: () => NativeMarketplaceHttp): MarketplaceTransport {
  return async ({ url, init }) => {
    if (init.body != null && typeof init.body !== 'string') {
      throw new Error('Direct marketplace HTTP requires a string request body');
    }
    if (init.signal?.aborted) throw new Error('Marketplace request aborted');
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, name) => { headers[name] = value; });
    const result = await getNative().requestAsync(url, init.method ?? 'GET', headers, init.body ?? null);
    // Preserve failures (including 418) for the shared marketplace error parser.
    const response = new Response([204, 205, 304].includes(result.status) ? null : result.body, {
      status: result.status, headers: result.headers,
    });
    Object.defineProperty(response, 'url', { value: result.url });
    return response;
  };
}
