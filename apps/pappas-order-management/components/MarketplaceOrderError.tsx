import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { getMarketplaceFailure } from '@my-small-business/marketplace';
import { ActionButton as Button } from '@/components/ui/ActionButton';
import { designTokens as t } from '@/lib/redesign';

export function MarketplaceOrderError({ error, admin, onRetry }: { error: unknown; admin: boolean; onRetry: () => void }) {
  const failure = getMarketplaceFailure(error, admin);
  return <View style={styles.panel}>
    <Text accessibilityRole="header" style={styles.title}>Could not load order details</Text>
    <Text accessibilityRole="alert">{failure.message}</Text>
    {failure.upstreamStatus != null && <Text>Marketplace HTTP status: {failure.upstreamStatus}</Text>}
    <Button mode="contained" icon="refresh" onPress={onRetry}>Retry</Button>
    {admin && failure.diagnostics && <>
      <Text style={styles.title}>Request and response details</Text>
      <Text style={styles.hint}>DD ATT Key is shown for admin debugging. Cookies and personal response data are excluded.</Text>
      <Text selectable accessibilityLabel="Marketplace request and response details" style={styles.diagnostics}>{JSON.stringify(failure.diagnostics, null, 2)}</Text>
    </>}
  </View>;
}
const styles = StyleSheet.create({
  panel: { padding: 20, gap: 16, alignItems: 'flex-start' },
  title: { fontSize: 18, fontWeight: '700', color: t.color.text },
  hint: { color: t.color.muted },
  diagnostics: { fontFamily: 'monospace', fontSize: 12, color: t.color.text },
});
