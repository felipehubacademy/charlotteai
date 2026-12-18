// hooks/usePushNotifications.ts
// Registers Expo Push Token, saves to Supabase, handles received notifications

import { isSeasonalPush } from '@/lib/seasonalCampaign';
import { requestPaywallOpen } from '@/lib/paywallContext';
import React from 'react';
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { supabase } from '@/lib/supabase';
import { systemIsPt } from '@/lib/systemLang';
import { track } from '@/lib/analytics';
import { Application, Device } from '@/lib/nativeOptional';

// Expo Go uses executionEnvironment === 'storeClient' OR appOwnership === 'expo'.
// TestFlight and production builds use 'standalone'.
// We only skip push registration in true Expo Go — never in TestFlight/production.
const IS_EXPO_GO =
  Constants.appOwnership === 'expo' &&
  (Constants as any).executionEnvironment === 'storeClient';

const EXPO_PROJECT_ID = 'da14586b-2944-4150-b8ad-5ff7e32af6e2';

// Note: setNotificationHandler is called inside the hook to avoid
// crashing during module-level TurboModule initialization.

// ── XP milestone thresholds ──────────────────────────────────────────────────
const XP_MILESTONES = [100, 250, 500, 1000, 2500, 5000, 10000];

export function checkXPMilestone(prevXP: number, newXP: number): number | null {
  for (const milestone of XP_MILESTONES) {
    if (prevXP < milestone && newXP >= milestone) return milestone;
  }
  return null;
}

export async function sendXPMilestoneNotification(milestone: number) {
  await Notifications.scheduleNotificationAsync({
    content: {
      title: systemIsPt ? 'Marco alcançado!' : 'Milestone reached!',
      body: systemIsPt
        ? `Você chegou a ${milestone.toLocaleString('pt-BR')} XP! Continue praticando com a Charlotte.`
        : `You reached ${milestone.toLocaleString('en-US')} XP! Keep practicing with Charlotte.`,
      sound: true,
    },
    trigger: null, // immediately
  });
}

// ── Pedido de permissão depois da 1ª vitória (Primeiros passos, docs/pre-novice-proposta.md) ─────
// Conta nova: o app não pede a permissão logo no cadastro. Pede no fim da 1ª aula ou da 1ª lição, quando a
// pessoa já viu que consegue. Contas antigas seguem como antes (pede ao abrir).
const askedKey = (uid: string) => `push_asked_after_win_${uid}`;
async function setupChannel() {
  if (Platform.OS !== 'android') return;
  try {
    await Notifications.setNotificationChannelAsync('charlotte', {
      name: 'Queizy',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#DCFF4A',
    });
  } catch (e) {
    console.warn('Android notification channel failed:', e);
  }
}
/** Pede a permissão de notificação (uma vez por conta neste aparelho) e grava o token. */
export async function askPushAfterFirstWin(userId: string | undefined | null): Promise<void> {
  if (!userId) return;
  try {
    if (await SecureStore.getItemAsync(askedKey(userId))) return;
    await SecureStore.setItemAsync(askedKey(userId), '1');
    await setupChannel();
    const token = await registerForPushNotifications();
    if (token) await saveTokenToSupabase(userId, token);
  } catch { /* sem permissão: segue sem push */ }
}

// ── Main hook ────────────────────────────────────────────────────────────────
// deferAsk: conta nova (a abertura ainda não terminou, ou terminou há pouco): só registra se a permissão já
// existe; o pedido fica para askPushAfterFirstWin. ready = o perfil já carregou (para saber se é conta nova).
export function usePushNotifications(userId?: string, opts?: { ready: boolean; deferAsk: boolean }) {
  const notificationListener = React.useRef<Notifications.Subscription | undefined>(undefined);
  const responseListener = React.useRef<Notifications.Subscription | undefined>(undefined);

  React.useEffect(() => {
    // Configure how notifications appear while the app is open.
    // Must run inside useEffect (not at module level) to avoid TurboModule
    // initialization crash on iOS.
    try {
      Notifications.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowAlert: true,
          shouldShowBanner: true,
          shouldShowList: true,
          shouldPlaySound: true,
          shouldSetBadge: false,
        }),
      });
    } catch (e) {
      console.warn('setNotificationHandler failed:', e);
    }

    if (!userId) return;
    if (opts && !opts.ready) return;
    const deferAsk = !!opts?.deferAsk;

    let mounted = true;

    const setup = async () => {
      // Canal Android ANTES da permissão e do token: no Android 13+ o pedido de
      // permissão só aparece direito se já existir um canal. O servidor manda
      // channelId 'charlotte' em todo push (lib/expo-notification-service.ts).
      if (Platform.OS === 'android') {
        try {
          await Notifications.setNotificationChannelAsync('charlotte', {
            name: 'Queizy',
            importance: Notifications.AndroidImportance.MAX,
            vibrationPattern: [0, 250, 250, 250],
            lightColor: '#DCFF4A',
          });
        } catch (e) {
          console.warn('Android notification channel failed:', e);
        }
      }

      if (deferAsk && !(await SecureStore.getItemAsync(askedKey(userId)).catch(() => null))) {
        const { status } = await Notifications.getPermissionsAsync().catch(() => ({ status: 'undetermined' } as any));
        if (status !== 'granted') return; // pede depois da 1ª vitória
      }
      const token = await registerForPushNotifications();
      if (token && mounted) {
        await saveTokenToSupabase(userId, token);
      }
    };

    setup();

    // Notification received while app is in foreground
    notificationListener.current = Notifications.addNotificationReceivedListener(notification => {
      console.log('Push received:', notification.request.content.title);
    });

    // User tapped a notification — deep link to the right screen
    responseListener.current = Notifications.addNotificationResponseReceivedListener(response => {
      const data = response.notification.request.content.data as any;
      console.log('Push tapped:', data);

      // Toque no push → analytics. Com o app fechado, o toque chega antes da
      // tela inicial identificar o aluno (identifyUser); a espera cobre a
      // abertura. Se ainda assim não houver aluno identificado, o evento se perde.
      try {
        const props: Record<string, string | number | boolean | null> = {
          type: typeof data?.type === 'string' ? data.type : 'unknown',
        };
        for (const k of ['screen', 'kind', 'challenge', 'campaign', 'category']) {
          const v = data?.[k];
          if (typeof v === 'string' || typeof v === 'number') props[k] = v;
        }
        const cat = response.notification.request.content.categoryIdentifier;
        if (cat && !props.category) props.category = cat;
        setTimeout(() => track('notification_tapped', props), 5000);
      } catch { /* analytics nunca atrapalha a navegação */ }

      // Map notification type → app route
      try {
        switch (data?.type) {
          case 'streak_reminder':
          case 'daily_reminder':
          case 'charlotte_message':
            router.push('/(app)/(tabs)/practice' as any);
            break;
          case 'buddy_nudge':
          case 'buddy_rivalry':
          case 'rally_invite':
          case 'friend_request':
          case 'friend_accepted':
          case 'rally_update':
          case 'rally_reminder':
          case 'rally_result':
          case 'buddy_joined':
            router.push('/(app)/study-together' as any);
            break;
          case 'web_sub_notice': // assinatura do site: fim do teste, cobrança recusada → Perfil (Gerenciar assinatura)
            router.push('/(app)/(tabs)/profile' as any);
            break;
          case 'support_reply': // equipe respondeu no chat de suporte
            router.push('/(app)/support-chat' as any);
            break;
          case 'weekly_challenge': // desafio da semana: abre a tela de Metas
          case 'goal_reminder':
            router.push('/(app)/goals' as any);
            break;
          case 'achievement_cheer':
            router.push('/(app)/achievements' as any);
            break;
          case 'rank_up':        // ranking da semana: abre a tela de Ranking
          case 'rank_lost':
          case 'rank_threat':
          case 'rank_week_won':
            router.push('/(app)/leaderboard' as any);
            break;
          case 'xp_milestone':
            router.push('/(app)');  // home → stats visible
            break;
          default:
            router.push('/(app)');
            // Campanha sazonal (ny_*): abre a oferta por cima da tela inicial. Quem já assina não vê nada a mais
            // (o paywall só abre forçado para quem não tem acesso; ver PaywallModal).
            if (isSeasonalPush(data?.type)) setTimeout(() => requestPaywallOpen(), 600);
        }
      } catch (e) {
        console.warn('Push deep link failed:', e);
      }
    });

    return () => {
      mounted = false;
      // SDK 54: subscriptions expose .remove() directly (removeNotificationSubscription removed)
      notificationListener.current?.remove?.();
      responseListener.current?.remove?.();
    };
  }, [userId, opts?.ready]); // eslint-disable-line react-hooks/exhaustive-deps
}

// ── Registration ─────────────────────────────────────────────────────────────
// Simulador e versão de desenvolvimento não cadastram push: o token deles entrava na conta como mais um
// aparelho (ou no lugar do telefone de verdade) e a Apple recusava a entrega (DeveloperError).
async function isTestInstall(): Promise<boolean> {
  if (__DEV__) return true;
  try {
    if (Device?.isDevice === false) return true; // simulador do iPhone ou emulador Android
    if (Platform.OS === 'ios' && Application) {
      const type = await Application.getIosApplicationReleaseTypeAsync();
      return type === Application.ApplicationReleaseType.SIMULATOR
        || type === Application.ApplicationReleaseType.DEVELOPMENT;
    }
  } catch { /* sem como saber: segue como aparelho de verdade */ }
  return false;
}

async function registerForPushNotifications(): Promise<string | null> {
  try {
    if (await isTestInstall()) {
      console.log('Push: simulador ou versão de desenvolvimento, sem cadastro');
      return null;
    }
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;

    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }

    if (finalStatus !== 'granted') {
      console.log('Push permission denied');
      return null;
    }

    const { data: token } = await Notifications.getExpoPushTokenAsync({
      projectId: EXPO_PROJECT_ID,
    });

    console.log('Expo Push Token:', token);
    console.log('Push env — appOwnership:', Constants.appOwnership, '| executionEnvironment:', (Constants as any).executionEnvironment);
    return token;
  } catch (e) {
    console.warn('Push registration failed:', e);
    return null;
  }
}

// Identificação do aparelho para o push. iPhone: identifierForVendor, a mesma para todos os apps
// da mesma empresa no aparelho (loja, TestFlight e versão de desenvolvimento). Android: Android ID.
// Sem o módulo nativo ou sem valor, segue sem identificação (o envio funciona como antes).
async function getPushDeviceId(): Promise<string | null> {
  try {
    if (!Application) return null;
    const id = Platform.OS === 'ios'
      ? await Application.getIosIdForVendorAsync()
      : Platform.OS === 'android' ? Application.getAndroidId() : null;
    return id ? `${Platform.OS}:${id}` : null;
  } catch {
    return null;
  }
}

// ── Save token to Supabase ───────────────────────────────────────────────────
// Invariant: a given Expo push token belongs to exactly one charlotte_users
// row at a time. When the same physical device logs into a second account
// (common in testing), we must clear the token from the prior owner, otherwise
// every cron sends N copies to the same device — one per account still
// listing it.
async function saveTokenToSupabase(userId: string, token: string) {
  // 1. Clear this token from any other user that still has it.
  const { error: clearErr } = await supabase
    .from('charlotte_users')
    .update({ expo_push_token: null })
    .eq('expo_push_token', token)
    .neq('id', userId);
  if (clearErr) {
    console.warn('Push token takeover clear error:', clearErr.message);
  }

  // 2. Assign it to the current user, com o idioma do aparelho: os pushes
  //    saem nesse idioma (regra do app: tudo fora do conteúdo segue o aparelho).
  //    Vão juntos o sistema e a identificação do aparelho: o banco guarda um token só
  //    por aparelho (loja e versão de testes no mesmo iPhone não recebem o push duas vezes).
  const base = { expo_push_token: token, app_language: systemIsPt ? 'pt' : 'en' };
  const deviceId = await getPushDeviceId();
  let { error, data } = await supabase
    .from('charlotte_users')
    .update({ ...base, app_platform: Platform.OS, ...(deviceId ? { push_device_id: deviceId } : {}) })
    .eq('id', userId)
    .select('id');
  if (error && /push_device_id|app_platform/.test(error.message)) {
    // Banco ainda sem a coluna nova: grava como antes, para o aparelho não ficar sem push.
    ({ error, data } = await supabase.from('charlotte_users').update(base).eq('id', userId).select('id'));
  }

  if (error) {
    console.warn('Failed to save push token:', error.message);
  } else if (!data?.length) {
    console.warn('Push token update: no charlotte_users row found for', userId);
  } else {
    console.log('Push token saved to Supabase');
  }
}
