import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useSession } from '@/auth/session-provider';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';

function parseAccount(value: string | undefined): 'A' | 'B' | null {
  return value === 'A' || value === 'B' ? value : null;
}

/**
 * E2E test login: `babytrack://dev-login?account=A&reset=true` signs in a dev-only test account
 * (backend dev profile). Release builds and invalid params just go home.
 */
export default function DevLoginScreen() {
  const { t } = useTranslation();
  const { session, devSignIn } = useSession();
  const params = useLocalSearchParams<{ account?: string; reset?: string }>();
  const account = parseAccount(params.account);
  const reset = params.reset === 'true';
  // One sign-in per visit, even if the effect runs twice
  const startedRef = useRef(false);
  const [status, setStatus] = useState<'pending' | 'done' | 'failed'>('pending');

  useEffect(() => {
    if (!__DEV__ || !account || startedRef.current) return;
    startedRef.current = true;
    devSignIn(account, reset)
      .then(() => setStatus('done'))
      .catch((e) => {
        console.error('[DevLogin] sign-in failed', e);
        setStatus('failed');
      });
  }, [account, reset, devSignIn]);

  // Navigate only once the new session has rendered, so the (app) guard already lets it through
  useEffect(() => {
    if (status === 'failed' || (status === 'done' && session)) router.replace('/');
  }, [status, session]);

  if (!__DEV__ || !account) return <Redirect href="/" />;

  return (
    <ThemedView style={styles.container}>
      <ThemedText type="small" themeColor="textSecondary">
        {t('common.loading')}
      </ThemedText>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
