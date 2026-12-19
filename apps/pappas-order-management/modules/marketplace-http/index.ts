import { requireNativeModule } from 'expo-modules-core';
import type { NativeMarketplaceHttp } from '../../lib/marketplace-direct-http-core';

export function getNativeMarketplaceHttp(): NativeMarketplaceHttp {
  try {
    return requireNativeModule<NativeMarketplaceHttp>('MarketplaceHttp');
  } catch {
    throw new Error('Direct marketplace HTTP requires a new native app build. Rebuild and install the Android or iOS app.');
  }
}
