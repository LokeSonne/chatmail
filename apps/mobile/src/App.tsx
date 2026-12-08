import { checkRuntime, type RuntimeCheck } from '@chatmail/core';
import { themes, tokens } from '@chatmail/tokens';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, useColorScheme, View } from 'react-native';

/** Placeholder until the real screens (#43): shows whether the core runs on this device. */
export function App() {
  const colors = themes[useColorScheme() === 'dark' ? 'dark' : 'light'];
  const [checks, setChecks] = useState<RuntimeCheck[]>();

  useEffect(() => {
    checkRuntime().then((results) => {
      for (const c of results) if (!c.ok) console.warn(`Core check failed: ${c.name}: ${c.error}`);
      setChecks(results);
    });
  }, []);

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={styles.page}>
      <StatusBar style="auto" />
      <Text style={[styles.title, { color: colors.text }]}>Coast</Text>
      <Text style={[styles.subtitle, { color: colors.textSecondary }]}>Core runtime check</Text>
      {!checks && <Text style={{ color: colors.textMuted }}>Checking…</Text>}
      {checks?.map((c) => (
        <View key={c.name} style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.name, { color: colors.text }]}>
            {c.ok ? '✓' : '✗'} {c.name}
          </Text>
          {c.error && <Text style={{ color: colors.warningText }}>{c.error}</Text>}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: tokens.space[4], paddingTop: tokens.space[16], gap: tokens.space[2] },
  title: { fontSize: tokens.fontSize['3xl'], fontWeight: '700' },
  subtitle: { fontSize: tokens.fontSize.xl, marginBottom: tokens.space[2] },
  row: { padding: tokens.space[3], borderRadius: tokens.radius.lg, borderWidth: tokens.borderWidth.hairline, gap: tokens.space[1] },
  name: { fontSize: tokens.fontSize.lg },
});
