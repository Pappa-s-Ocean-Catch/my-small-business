import { ActionButton as PaperButton } from '@/components/ui/ActionButton';
import { AsyncState } from '@/components/ui';
import { FullScreenModal } from '@/components/ui/FullScreenModal';
import { designTokens as t } from '@/lib/redesign';
import React, { useMemo, useRef, useState } from 'react';
import {
  Linking,
  NativeModules,
  Platform,
  StyleSheet,
  TurboModuleRegistry,
  UIManager,
  View,
} from 'react-native';
import { IconButton, Surface } from 'react-native-paper';
import type { WebView as WebViewType } from 'react-native-webview';

type Props = {
  visible: boolean;
  url: string | null;
  title?: string;
  subtitle?: string;
  onClose: () => void;
};

function getNativeWebViewComponent(): typeof WebViewType | null {
  if (Platform.OS === 'web') return null;
  try {
    const hasNativeModule = Boolean(
      TurboModuleRegistry?.get?.('RNCWebViewModule') ||
        (NativeModules as Record<string, unknown> | undefined)?.RNCWebViewModule ||
        UIManager?.getViewManagerConfig?.('RNCWebView')
    );
    if (!hasNativeModule) return null;
    // Lazily require so pre-rebuild OTA/dev-client binaries never throw on module import.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-webview') as { WebView?: typeof WebViewType; default?: typeof WebViewType };
    return mod.WebView ?? mod.default ?? null;
  } catch {
    return null;
  }
}

export function DriverTrackingModal({
  visible,
  url,
  title = 'Live Driver Tracking',
  subtitle = 'Live courier location',
  onClose,
}: Props) {
  const webViewRef = useRef<WebViewType | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  const NativeWebView = useMemo(() => (visible ? getNativeWebViewComponent() : null), [visible]);

  const handleReload = () => {
    setLoadError(null);
    if (webViewRef.current) {
      webViewRef.current.reload();
    } else {
      setReloadKey((k) => k + 1);
    }
  };

  return (
    <FullScreenModal
      visible={visible && Boolean(url)}
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      closeLabel="Close live tracking"
      actions={
        url ? (
          <IconButton
            icon="refresh"
            iconColor="#f8fafc"
            accessibilityLabel="Reload tracking map"
            onPress={handleReload}
          />
        ) : undefined
      }
      footer={
        <Surface style={styles.actionBar} elevation={0}>
          <View style={styles.secondaryActions}>
            <PaperButton
              mode="outlined"
              icon="refresh"
              onPress={handleReload}
              style={styles.actionButton}
              contentStyle={styles.actionButtonContent}
            >
              Reload
            </PaperButton>
            {url ? (
              <PaperButton
                mode="outlined"
                icon="open-in-new"
                onPress={() => void Linking.openURL(url)}
                style={styles.actionButton}
                contentStyle={styles.actionButtonContent}
              >
                Open in Browser
              </PaperButton>
            ) : null}
          </View>
          <PaperButton
            mode="contained"
            onPress={onClose}
            style={styles.primaryActionButton}
            contentStyle={styles.primaryActionButtonContent}
          >
            Done
          </PaperButton>
        </Surface>
      }
    >
      <View style={styles.body}>
        {!url ? (
          <AsyncState
            icon="map-marker-off-outline"
            title="No tracking link available"
            description="A tracking URL has not been issued for this delivery yet."
          />
        ) : Platform.OS === 'web' ? (
          React.createElement('iframe', {
            key: reloadKey,
            src: url,
            title: 'Live driver tracking',
            style: {
              border: 'none',
              width: '100%',
              height: '100%',
              flex: 1,
              backgroundColor: '#ffffff',
            },
          })
        ) : loadError ? (
          <AsyncState
            icon="map-marker-alert-outline"
            title="Tracking map couldn’t load"
            description={loadError}
            retryLabel="Try again"
            retryMode="contained"
            onRetry={handleReload}
          />
        ) : NativeWebView ? (
          <NativeWebView
            ref={webViewRef}
            key={reloadKey}
            source={{ uri: url }}
            style={styles.webview}
            startInLoadingState
            javaScriptEnabled
            domStorageEnabled
            renderLoading={() => (
              <View style={styles.loadingOverlay}>
                <AsyncState loading title="Loading live tracking map..." />
              </View>
            )}
            onError={(event) => {
              setLoadError(event.nativeEvent?.description || 'Failed to load tracking page.');
            }}
          />
        ) : (
          <AsyncState
            icon="map-marker-outline"
            title="Rebuild dev client for embedded map"
            description="Embedded WebView support was just added. Rebuild the Android/iOS dev client once to view the live map inside the app, or open in browser below."
            retryLabel="Open in Browser"
            retryMode="contained"
            onRetry={() => void Linking.openURL(url)}
          />
        )}
      </View>
    </FullScreenModal>
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
    backgroundColor: t.color.surface,
  },
  webview: {
    flex: 1,
    backgroundColor: t.color.surface,
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: t.color.background,
    justifyContent: 'center',
    alignItems: 'center',
  },
  actionBar: {
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: t.color.surface,
    borderTopWidth: 1,
    borderTopColor: t.color.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
  },
  secondaryActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  actionButton: {
    borderRadius: 12,
    borderColor: t.color.border,
    backgroundColor: '#fff',
  },
  actionButtonContent: {
    minHeight: 48,
  },
  primaryActionButton: {
    borderRadius: t.radius.control,
    backgroundColor: t.color.primary,
  },
  primaryActionButtonContent: {
    height: 48,
  },
});
