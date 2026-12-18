type ProviderConfig = Record<string, string | number | boolean | null>;
export type AppSession = { cookies: string; providerConfig: ProviderConfig };

export function parseAppSession(body: unknown, existingConfig: ProviderConfig): AppSession {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid session payload');
  const input = body as Record<string, unknown>;
  if (typeof input.cookies !== 'string' || !input.cookies.trim()
    || Buffer.byteLength(input.cookies, 'utf8') > 65536 || /[\r\n]/.test(input.cookies)) {
    throw new Error('Invalid session cookies');
  }
  if (input.providerConfig != null && (typeof input.providerConfig !== 'object' || Array.isArray(input.providerConfig))) {
    throw new Error('Invalid provider configuration');
  }
  const incoming = (input.providerConfig ?? {}) as Record<string, unknown>;
  const providerConfig = { ...existingConfig };
  for (const name of ['businessId', 'storeId', 'ddAttKey']) {
    const value = incoming[name];
    if (value === undefined || value === null || value === '') continue;
    if (name === 'ddAttKey' && typeof value !== 'string') throw new Error('Invalid DoorDash key');
    if ((typeof value !== 'string' && typeof value !== 'number')
      || String(value).length > 8192 || /[\r\n]/.test(String(value))) throw new Error('Invalid provider configuration');
    if (name !== 'ddAttKey' && (!Number.isSafeInteger(Number(value)) || Number(value) <= 0)) throw new Error('Invalid store configuration');
    providerConfig[name] = name === 'ddAttKey' ? value : typeof value === 'string' ? value.trim() : value;
  }
  return { cookies: input.cookies.trim(), providerConfig };
}

export async function syncAppSession<T>(session: AppSession, dependencies: {
  validate: (session: AppSession) => Promise<void>;
  save: (session: AppSession) => Promise<T>;
}): Promise<T> {
  await dependencies.validate(session);
  return dependencies.save(session);
}
