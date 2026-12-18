import React, { useMemo, useRef, useState } from 'react';
import { Keyboard, NativeModules, Platform, ScrollView, StyleSheet, TurboModuleRegistry, UIManager, View } from 'react-native';
import { ActivityIndicator, Text } from 'react-native-paper';
import type { WebView as WebViewType } from 'react-native-webview';
import { FullScreenModal } from '@/components/ui/FullScreenModal';
import { ActionButton as Button } from '@/components/ui/ActionButton';
import { FormField } from '@/components/ui';
import { designTokens as t } from '@/lib/redesign';
import { syncMarketplaceLoginSession, type MarketplaceCredentialStatus, type MarketplaceProvider } from '@/lib/marketplace';
import { buildMarketplaceLoginPayload, createMarketplaceLoginDraft, createLoginModalHandoff, MARKETPLACE_COOKIE_URLS, MARKETPLACE_LOGIN_SCRIPT, MARKETPLACE_LOGIN_URLS, parseMarketplaceLoginCapture } from '@/lib/marketplace-login';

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
  const busyRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [loading, setLoading] = useState(Boolean(WebView));
  const [step, setStep] = useState<'browser' | 'review'>('browser');
  const [draft, setDraft] = useState(() => createMarketplaceLoginDraft('', providerConfig, {}));
  const [error, setError] = useState<string | null>(null);
  const [keyCaptured, setKeyCaptured] = useState(false);
  const [reviewUsesCapturedKey, setReviewUsesCapturedKey] = useState(false);
  const busy = saving || capturing;
  const label = provider === 'doordash' ? 'DoorDash' : 'Uber Eats';
  const edit = (key: keyof typeof draft, value: string) => setDraft((previous) => ({ ...previous, [key]: value }));

  const reviewSession = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    Keyboard.dismiss();
    setCapturing(true);
    setError(null);
    try {
      const CookieManager = (require('@preeternal/react-native-cookie-manager') as typeof import('@preeternal/react-native-cookie-manager')).default;
      const cookies = await CookieManager.getCookieHeader(MARKETPLACE_COOKIE_URLS[provider], Platform.OS === 'ios');
      setDraft(createMarketplaceLoginDraft(cookies, providerConfig, capture.current));
      setReviewUsesCapturedKey(Boolean(capture.current.ddAttKey));
    } catch {
      // Manual override remains available even if the native store cannot be read.
      setError('Could not read the browser session. You can paste the cookie and key below, or return to the portal and retry.');
    } finally {
      setStep('review');
      busyRef.current = false;
      setCapturing(false);
    }
  };

  const save = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    Keyboard.dismiss();
    setSaving(true);
    setError(null);
    try {
      // Sync exactly the reviewed values, not a fresh capture that could replace edits.
      const payload = buildMarketplaceLoginPayload(provider, draft, providerConfig);
      const status = await syncMarketplaceLoginSession(provider, payload);
      handoff.closeThenOpen(() => setVisible(false), () => onSaved(status));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not validate the session. Check the values and retry.');
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  };

  return <FullScreenModal
    visible={visible} onDismissed={() => handoff.didDismiss()} title={step === 'review' ? `Review ${label} session` : `Log in to ${label}`}
    subtitle={step === 'review' ? 'Review or replace the values. Sync saves only after validation succeeds.' : 'Already signed in? Open Orders, then review your current session.'}
    onClose={() => { if (!busyRef.current) close(); }} disabled={busy}
    footer={<View style={styles.footer}>
      {provider === 'doordash' && step === 'browser' && <Text style={styles.hint}>{keyCaptured ? 'DoorDash session key detected.' : 'Open Orders to detect the current DoorDash session key.'}</Text>}
      {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      <View style={styles.buttons}>
        <Button mode="outlined" disabled={busy} onPress={close}>Cancel</Button>
        {step === 'browser' ? <>
          <Button mode="outlined" disabled={busy || !WebView} onPress={() => { setError(null); browser.current?.reload(); }}>Reload portal</Button>
          <Button mode="contained" loading={capturing} disabled={busy} onPress={() => void reviewSession()}>Review session</Button>
        </> : <>
          <Button mode="outlined" disabled={busy} onPress={() => { Keyboard.dismiss(); setError(null); setStep('browser'); }}>Back to portal</Button>
          <Button mode="outlined" loading={capturing} disabled={busy} onPress={() => void reviewSession()}>Capture again</Button>
          <Button mode="contained" loading={saving} disabled={busy} onPress={() => void save()}>Validate and sync</Button>
        </>}
      </View>
    </View>}
  >
    <View style={[styles.browser, step === 'review' && styles.hidden]}>
      {WebView ? <>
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
          onError={() => { setLoading(false); setError('Could not load the merchant portal. Reload it, or review and paste session values manually.'); }}
          onHttpError={() => setError('The merchant portal returned an error. Reload it, or review and paste session values manually.')}
          onMessage={(event) => {
            const metadata = parseMarketplaceLoginCapture(provider, event.nativeEvent.url, event.nativeEvent.data);
            if (metadata) {
              capture.current = { ...capture.current, ...metadata };
              if (metadata.ddAttKey) setKeyCaptured(true);
            }
          }}
        />
      </> : <View style={styles.unavailable}><Text>In-app login needs the native WebView module. Rebuild the app, or tap Review session to paste session values manually.</Text></View>}
    </View>
    {step === 'review' && <ScrollView style={styles.browser} contentContainerStyle={styles.review} keyboardShouldPersistTaps="handled">
      <Text>The values below will replace the saved session only if order fetching succeeds. You can edit them even when the portal restored an existing login.</Text>
      <FormField label="Cookie header value" value={draft.cookies} onChangeText={(value) => edit('cookies', value)} multiline numberOfLines={6} autoCapitalize="none" autoCorrect={false} spellCheck={false} textContentType="none" autoComplete="off" smartInsertDelete={false} disabled={busy} />
      {provider === 'doordash' && <>
        <Text style={styles.hint}>{reviewUsesCapturedKey ? 'Key captured from the portal. You can replace it below.' : 'Saved key shown below. You can replace it with the current portal key.'}</Text>
        <FormField label="DD ATT Key" value={draft.ddAttKey} onChangeText={(value) => edit('ddAttKey', value)} multiline numberOfLines={3} autoCapitalize="none" autoCorrect={false} spellCheck={false} textContentType="none" autoComplete="off" smartInsertDelete={false} disabled={busy} />
        <FormField label="Business ID" value={draft.businessId} onChangeText={(value) => edit('businessId', value)} keyboardType="numeric" disabled={busy} />
        <FormField label="Store ID" value={draft.storeId} onChangeText={(value) => edit('storeId', value)} keyboardType="numeric" disabled={busy} />
      </>}
    </ScrollView>}
  </FullScreenModal>;
}
const styles = StyleSheet.create({
  browser: { flex: 1 },
  hidden: { display: 'none' },
  review: { padding: 20, gap: 16 },
  footer: { padding: 16, gap: 12, backgroundColor: t.color.background },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 12 },
  hint: { color: t.color.muted },
  error: { color: '#b91c1c' },
  progress: { padding: 8 },
  unavailable: { flex: 1, padding: 24, justifyContent: 'center' },
});
