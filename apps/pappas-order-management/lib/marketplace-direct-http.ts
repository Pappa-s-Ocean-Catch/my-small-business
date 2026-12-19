import { Platform } from 'react-native';
import { getNativeMarketplaceHttp } from '../modules/marketplace-http';
import { createMarketplaceDirectHttpTransport } from './marketplace-direct-http-core';

export const marketplaceDirectHttpTransport = Platform.OS === 'android' || Platform.OS === 'ios'
  ? createMarketplaceDirectHttpTransport(getNativeMarketplaceHttp)
  : undefined;
