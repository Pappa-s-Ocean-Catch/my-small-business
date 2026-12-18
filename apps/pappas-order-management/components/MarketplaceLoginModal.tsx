import React, { useMemo, useRef, useState } from 'react';
import { NativeModules, Platform, StyleSheet, TurboModuleRegistry, UIManager, View } from 'react-native';
import { ActivityIndicator, Text } from 'react-native-paper';
import type { WebView as WebViewType } from 'react-native-webview';
import { FullScreenModal } from '@/components/ui/FullScreenModal';
import { ActionButton as Button } from '@/components/ui/ActionButton';
import { designTokens as t } from '@/lib/redesign';
import { syncMarketplaceLoginSession, type MarketplaceCredentialStatus, type MarketplaceProvider } from '@/lib/marketplace';
import { createLoginModalHandoff, MARKETPLACE_COOKIE_URLS, MARKETPLACE_LOGIN_SCRIPT, MARKETPLACE_LOGIN_URLS, parseMarketplaceLoginCapture, validateLoginCookies } from '@/lib/marketplace-login';

type Props = {
  provider: MarketplaceProvider;
  providerConfig: Record<string, string | number | boolean | null>;
  onClose: () => void;
  onSaved: (status: MarketplaceCredentialStatus) => void;
};

function getWebView(): typeof WebViewType | null {
  if (Platform.OS === 'web') return null;
  try {
    if (!(TurboModuleRegistry.get('RNCWebViewModule') || NativeModules.RNCWebViewModule || UIManager.getViewManagerConfig('RNCWebView'))) return null;
    const mod = require('react-native-webview') as { WebView?: typeof WebViewType; default?: typeof WebViewType };
    return mod.WebView ?? mod.default ?? null;
  } catch { return null; }
}

export function MarketplaceLoginModal({ provider, providerConfig, onClose, onSaved }: Props) {
  const WebView = useMemo(getWebView, []);
  const handoff = useMemo(() => createLoginModalHandoff(Platform.OS === 'ios'), []);
  const [visible, setVisible] = useState(true);
  const close = () => handoff.closeThenOpen(() => setVisible(false), onClose);
  const browser = useRef<WebViewType | null>(null);
  const capture = useRef<Record<string, string | number>>({});
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [keyCaptured, setKeyCaptured] = useState(false);
  const label = provider === 'doordash' ? 'DoorDash' : 'Uber Eats';

  const save = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      // Lazy import keeps older native app binaries usable with the manual editor.
      const CookieManager = (require('@preeternal/react-native-cookie-manager') as typeof import('@preeternal/react-native-cookie-manager')).default;
      const cookies = await CookieManager.getCookieHeader(MARKETPLACE_COOKIE_URLS[provider], Platform.OS === 'ios');
      validateLoginCookies(provider, cookies);
      const config = { ...providerConfig, ...capture.current };
      if (provider === 'doordash' && (!Number(config.storeId) || !Number(config.businessId))) {
        throw new Error('Select your store and open Orders. If store details are not detected, close this screen and enter Business ID and Store ID in connection settings.');
      }
      if (provider === 'doordash' && !String(config.ddAttKey || '').trim()) {
        throw new Error('Open DoorDash Orders to capture the DD key. If it is not detected, enter DD ATT Key in connection settings and retry.');
      }
      const status = await syncMarketplaceLoginSession(provider, { cookies, providerConfig: config });
      handoff.closeThenOpen(() => setVisible(false), () => onSaved(status));
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      setError(/CookieManager|TurboModule|native module/i.test(message)
        ? 'Native cookie support is unavailable. Rebuild the Android/iOS app, or use the existing manual connection option.'
        : message || 'Could not sync the session. Finish signing in and retry.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return <FullScreenModal
    visible={visible} onDismissed={() => handoff.didDismiss()} title={`Log in to ${label}`}
    subtitle="Sign in, select your store, then save your session."
    onClose={() => { if (!savingRef.current) close(); }} disabled={saving}
    footer={<View style={styles.footer}>
      {provider === 'doordash' && <Text style={styles.hint}>{keyCaptured ? 'DoorDash session key detected.' : 'Open Orders after login to detect the DoorDash session key.'}</Text>}
      {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      <View style={styles.buttons}>
        <Button mode="outlined" disabled={saving} onPress={close}>Cancel</Button>
        <Button mode="outlined" disabled={saving || !WebView} onPress={() => { setError(null); browser.current?.reload(); }}>Reload</Button>
        <Button mode="contained" loading={saving} disabled={saving || !WebView || loading} onPress={() => void save()}>Save session</Button>
      </View>
    </View>}
  >
    {WebView ? <View style={styles.browser}>
      {loading && <ActivityIndicator style={styles.progress} accessibilityLabel="Loading merchant portal" />}
      <WebView ref={browser}
        source={{ uri: MARKETPLACE_LOGIN_URLS[provider] }}
        style={styles.browser}
        javaScriptEnabled domStorageEnabled thirdPartyCookiesEnabled
        setSupportMultipleWindows={false}
        injectedJavaScriptBeforeContentLoaded={MARKETPLACE_LOGIN_SCRIPT}
        injectedJavaScript={MARKETPLACE_LOGIN_SCRIPT}
        originWhitelist={['https://*', 'about:blank']}
        onShouldStartLoadWithRequest={(request) => request.url === 'about:blank' || request.url.startsWith('https://')}
        onLoadStart={() => setLoading(true)}
        onLoadEnd={() => setLoading(false)}
        onError={() => { setLoading(false); setError('Could not load the merchant portal. Check your connection and tap Reload.'); }}
        onHttpError={() => setError('The merchant portal returned an error. Reload or use the existing extension/manual connection option.')}
        onMessage={(event) => {
          const metadata = parseMarketplaceLoginCapture(provider, event.nativeEvent.url, event.nativeEvent.data);
          if (metadata) {
            capture.current = { ...capture.current, ...metadata };
            if (metadata.ddAttKey) setKeyCaptured(true);
          }
        }}
      />
    </View> : <View style={styles.unavailable}><Text>In-app login needs the native WebView module. Rebuild the Android/iOS app, or use the extension/manual connection option.</Text></View>}
  </FullScreenModal>;
}
const styles = StyleSheet.create({
  browser: { flex: 1 },
  footer: { padding: 16, gap: 12, backgroundColor: t.color.background },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 12 },
  hint: { color: t.color.muted },
  error: { color: '#b91c1c' },
  progress: { padding: 8 },
  unavailable: { flex: 1, padding: 24, justifyContent: 'center' },
});
