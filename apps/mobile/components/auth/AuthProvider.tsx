import { createContext, useContext, useEffect, useRef, useState, ReactNode } from 'react';
import { unstable_batchedUpdates, AppState, AppStateStatus } from 'react-native';
import { Session } from '@supabase/supabase-js';
import { router } from 'expo-router';
import * as Linking from 'expo-linking';
import * as Sentry from '@sentry/react-native';
import { supabase, UserProfile } from '@/lib/supabase';
import { prenoviceOnboardingEnabled } from '@/lib/welcome';
import { usePushNotifications } from '@/hooks/usePushNotifications';
import Purchases from 'react-native-purchases';
import {
  initPurchases, identifyUser, resetUser, onCustomerInfoUpdate,
  ENTITLEMENT_ID, PRODUCT_MONTHLY, PRODUCT_YEARLY, syncSubscriptionToSupabase,
} from '@/lib/purchases';
import { deviceTimezone } from '@/lib/dateUtils';
import { prefetchGreeting } from '@/lib/greetingCache';
import Constants from 'expo-constants';
import { signInWithApple, signInWithGoogle, signOutSocial, type SocialProvider, type SocialResult } from '@/lib/socialAuth';
import { prefetchWelcomeVoice } from '@/lib/welcome';
import { syncStreakWidget } from '@/lib/streakWidget';
import { cacheGet, cacheSet } from '@/lib/offlineCache';
import { isNetworkError, startOfflineQueue } from '@/lib/offlineQueue';
import { prefetchVocabDue } from '@/lib/vocabOffline';

const API_BASE_URL_AUTH = (Constants.expoConfig?.extra?.apiBaseUrl as string) ?? 'https://charlotte.hubacademybr.com';

export interface AuthContextType {
  session: Session | null;
  profile: UserProfile | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  hasAccess: boolean;           // is_institutional OR active/trial subscription OR degustação
  isTaster: boolean;            // conta nova sem assinatura: só o 1º bloco da trilha (3 níveis)
  mustChangePassword: boolean;
  isPasswordRecovery: boolean;  // true when app opened via password reset email link
  clearPasswordRecovery: () => void; // call after reset-password screen handled
  signIn: (email: string, password: string) => Promise<void>;
  // Retorna a sessão criada. Com "Confirm email" LIGADO no Supabase, session
  // vem null (precisa confirmar). Com auto-confirm, session vem preenchida e o
  // app entra direto no trial (sem muro de "verifique seu e-mail").
  signUp: (email: string, password: string, name: string) => Promise<{ session: Session | null }>;
  // Entrar ou criar conta com Google / Apple (janela nativa). Lança SocialCancelled se a pessoa fechar.
  signInWithSocial: (provider: SocialProvider) => Promise<SocialResult>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Parse hash fragment tokens from a deep link URL (e.g. charlotte://auth/callback#access_token=...&type=recovery)
function parseHashParams(url: string): Record<string, string> {
  const hashIndex = url.indexOf('#');
  if (hashIndex === -1) return {};
  return Object.fromEntries(new URLSearchParams(url.slice(hashIndex + 1)));
}

/** Conta apagada de verdade (o servidor diz que o usuário não existe). Token vencido ("invalid JWT"), sessão
 *  expirada e falha de rede NÃO contam: antes o teste aceitava qualquer "invalid" e o app saía da conta sozinho
 *  ao voltar do segundo plano com o token vencido. Mesmo critério do middleware do site. */
function accountIsGone(ue: unknown): boolean {
  const e = ue as { code?: string; message?: string } | null;
  if (!e) return false;
  return e.code === 'user_not_found' || /user not found|does not exist/i.test(e.message ?? '');
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  const sessionRef = useRef<Session | null>(null);

  // Conta nova (até 7 dias, com os Primeiros passos no ar): a permissão de notificação é pedida depois da
  // 1ª vitória (askPushAfterFirstWin), não no cadastro.
  usePushNotifications(session?.user?.id, {
    ready: !!profile && profile.id === session?.user?.id,
    deferAsk: !!profile && prenoviceOnboardingEnabled(profile)
      && !!profile.created_at && Date.now() - new Date(profile.created_at).getTime() < 7 * 86400000,
  });

  // Manter ref sincronizada para uso no AppState handler
  useEffect(() => { sessionRef.current = session; }, [session]);

  // Initialise RevenueCat SDK once on mount (idempotent)
  useEffect(() => { initPurchases(); }, []);

  // Sincroniza profile local com RevenueCat em tempo real após compra/renewal/expiração.
  // Evita depender da escrita no Supabase (que pode sofrer delay ou ser bloqueada por RLS)
  // para destravar o paywall imediatamente após um purchase bem-sucedido.
  useEffect(() => {
    const unsubscribe = onCustomerInfoUpdate((info) => {
      // O SDK pode mandar cache velho depois do vencimento: confere a data (igual ao syncSubscriptionToSupabase).
      const exp = info.latestExpirationDate;
      const hasPremium = !!info.entitlements.active[ENTITLEMENT_ID] && !(exp && new Date(exp).getTime() < Date.now());
      const activeProduct = info.activeSubscriptions?.[0] ?? null;
      const nextProduct: 'monthly' | 'yearly' | null =
        // Android traz o plano básico no id ("...yearly:annual-plan"): compara pelo prefixo.
        activeProduct?.startsWith(PRODUCT_MONTHLY) ? 'monthly' :
        activeProduct?.startsWith(PRODUCT_YEARLY)  ? 'yearly'  : null;
      const nextExpires = info.latestExpirationDate ?? null;

      setProfile(prev => {
        if (!prev || prev.is_institutional) return prev;
        const nextStatus  = hasPremium ? 'active' : prev.subscription_status;
        const nextActive  = hasPremium ? true     : prev.is_active;
        const nextProd    = hasPremium ? nextProduct : prev.subscription_product;
        const nextExpAt   = hasPremium ? nextExpires : prev.subscription_expires_at;
        if (
          prev.subscription_status === nextStatus &&
          prev.is_active === nextActive &&
          prev.subscription_product === nextProd &&
          prev.subscription_expires_at === nextExpAt
        ) return prev;
        return {
          ...prev,
          subscription_status:     nextStatus,
          is_active:               nextActive,
          subscription_product:    nextProd,
          subscription_expires_at: nextExpAt,
        };
      });
    });
    return unsubscribe;
  }, []);

  // ── Refresh profile ao voltar para foreground ─────────────────────────────
  // Garante que trial_ends_at, subscription_status e is_active estejam
  // sempre atualizados sem depender de eventos push ou cron timing.
  //
  // Também valida entitlement no RevenueCat e re-sincroniza com Supabase.
  // Fecha a brecha onde user A compra, compra é transferida pra user B no RC
  // (via Transfer Behavior ou restore em outro device), mas Supabase de A
  // continua 'active' por nunca ter sido avisado.
  useEffect(() => {
    const handleAppState = async (nextState: AppStateStatus) => {
      if (nextState === 'active' && sessionRef.current?.user) {
        const userId = sessionRef.current.user.id;

        // 1) Valida entitlement com RC antes de ler o profile. Se RC não tem
        //    entitlement ativa E user já tinha status pago no Supabase, força
        //    'expired' (fecha brecha de transfer). Respeita grace (status='none').
        try {
          const current = await fetchProfile(userId).catch(() => null);
          // Invalida cache do RC para forcar busca fresh — sem isso,
          // getCustomerInfo pode retornar entitlement stale apos expiracao.
          await Purchases.invalidateCustomerInfoCache().catch(() => {});
          const info = await Purchases.getCustomerInfo();
          await syncSubscriptionToSupabase(userId, info, {
            previousStatus: current?.subscription_status ?? null,
            previousProduct: current?.subscription_product ?? null,
          });
        } catch (e) {
          console.warn('[AuthProvider] foreground RC check error:', e);
        }

        // 2) Re-lê profile (agora possivelmente corrigido pelo sync acima).
        const updated = await fetchProfile(userId).catch(() => null);
        if (updated) setProfile(updated);
        else {
          // Sem perfil: a conta pode ter sido apagada com o app aberto. Confere no servidor; se não existe mais,
          // sai da conta (falha de rede não derruba ninguém).
          const { data: u, error: ue } = await supabase.auth.getUser();
          const gone = !u?.user && accountIsGone(ue);
          if (gone) { await supabase.auth.signOut({ scope: 'local' }).catch(() => {}); return; }
        }
        // Salvar timezone do device para uso em triggers/crons server-side
        void (async () => {
          const tz = deviceTimezone();
          await supabase.from('charlotte_users').update({ timezone: tz }).eq('id', userId);
        })();
      }
    };

    const sub = AppState.addEventListener('change', handleAppState);
    return () => sub.remove();
  }, []);

  // ── Deep link handler: password reset email ────────────────────────────────
  // Supabase redirects to charlotte://auth/callback#access_token=...&type=recovery
  // after verifying the token_hash. Since detectSessionInUrl=false, we must parse
  // the URL ourselves, call setSession(), and flag the recovery flow.
  useEffect(() => {
    const handleUrl = async (url: string) => {
      const params = parseHashParams(url);
      if (!params.access_token || !params.refresh_token) return;

      console.log('[AuthProvider] Deep link detected — type:', params.type);
      const { error } = await supabase.auth.setSession({
        access_token:  params.access_token,
        refresh_token: params.refresh_token,
      });
      if (error) {
        console.error('[AuthProvider] setSession deep link error:', error.message);
        return;
      }

      if (params.type === 'recovery') {
        setIsPasswordRecovery(true);
      }
      // For type=signup / type=magiclink, setSession above is enough —
      // onAuthStateChange fires SIGNED_IN and the user is logged in normally.
    };

    // Cold start: app launched from the email link
    Linking.getInitialURL().then(url => { if (url) handleUrl(url); });

    // Warm start: app already open, link opened via OS
    const sub = Linking.addEventListener('url', ({ url }) => handleUrl(url));
    return () => sub.remove();
  }, []);

  const fetchProfile = async (userId: string): Promise<UserProfile | null> => {
    console.log('[AuthProvider] fetchProfile start for:', userId);
    const queryPromise = supabase
      .from('charlotte_users')
      .select('id, email, name, charlotte_level, placement_test_done, first_welcome_done, is_institutional, is_active, subscription_status, trial_ends_at, must_change_password, avatar_url, subscription_product, subscription_expires_at, beta_features, is_admin, active_character, family_picked_at, created_at, start_from_zero, onboarding_level_answer, prenovice_group')
      .eq('id', userId)
      .single();

    // 8-second safety net — prevents indefinite hang on cold boot (e.g. Keychain
    // contention or Supabase token-refresh delay blocking the HTTP request).
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<{ data: null; error: Error }>((resolve) => {
      timer = setTimeout(() => {
        console.warn('[AuthProvider] fetchProfile TIMEOUT for user:', userId);
        resolve({ data: null, error: new Error('fetchProfile timeout') });
      }, 8_000);
    });

    // O cronômetro é desligado assim que a consulta responde (antes ele disparava
    // depois do sucesso e registrava um falso TIMEOUT).
    const { data, error } = await Promise.race([queryPromise, timeoutPromise]).finally(() => clearTimeout(timer));

    if (error) {
      console.error('[AuthProvider] Erro ao buscar perfil:', (error as any).message ?? error);
      // Modo offline leve (2.0.4): sem internet, entra com o último perfil guardado no aparelho
      // (antes o app ficava preso na tela de carregamento). Conta apagada dá erro do banco, não de rede.
      if (isNetworkError(error)) {
        const cached = await cacheGet<UserProfile>(`profile_${userId}`);
        if (cached) { console.warn('[AuthProvider] sem internet: usando o perfil guardado'); startOfflineQueue(); return cached; }
      }
      return null;
    }
    console.log('[AuthProvider] fetchProfile success for:', userId);
    cacheSet(`profile_${userId}`, data);
    startOfflineQueue();
    prefetchVocabDue(userId);
    return data as UserProfile;
  };

  useEffect(() => {
    let mounted = true;
    let resolved = false;

    const markResolved = () => {
      if (mounted && !resolved) {
        resolved = true;
        setIsLoading(false);
      }
    };

    // Hard-timeout safety net: if onAuthStateChange never fires (e.g. network issue),
    // unblock the UI after 12 s instead of hanging forever.
    const hardTimeout = setTimeout(() => {
      if (!resolved) {
        console.warn('[AuthProvider] auth hard timeout — proceeding unauthenticated');
        markResolved();
      }
    }, 12_000);

    // onAuthStateChange fires INITIAL_SESSION on mount (even with no session),
    // so it is the primary mechanism to resolve auth state.
    //
    // KEY INVARIANT: setSession is called AFTER fetchProfile completes so that
    // React never renders the broken intermediate state (isAuthenticated=true,
    // profile=null), which causes the dot-spinner loop on cold boot in TestFlight.
    // Both setSession + setProfile are batched into a single React render via
    // unstable_batchedUpdates, keeping UI consistent.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (!mounted) return;
        console.log('[AuthProvider] event:', event, '| hasSession:', !!session?.user);

        if (!session?.user) {
          // No session — clear state and unblock loading immediately.
          unstable_batchedUpdates(() => {
            setSession(null);
            setProfile(null);
          });
          resetUser(); // logout from RevenueCat too
          Sentry.setUser(null); // limpa tag de aluno do Sentry
          clearTimeout(hardTimeout);
          markResolved();
          return;
        }

        if (event === 'PASSWORD_RECOVERY') {
          // Fired when detectSessionInUrl=true. Guard here as well in case the
          // flag is ever enabled, so the recovery screen always shows.
          setIsPasswordRecovery(true);
          setSession(session);
          clearTimeout(hardTimeout);
          markResolved();
          return;
        }

        if (event === 'USER_UPDATED') {
          // Password / email change — just refresh the session object, keep
          // the existing profile so the UI doesn't flicker.
          setSession(session);
          clearTimeout(hardTimeout);
          markResolved();
          return;
        }

        // INITIAL_SESSION / SIGNED_IN / TOKEN_REFRESHED:
        // Set the session synchronously (unblocks loading indicator via
        // app/index.tsx profile check) and then fetch the profile in a
        // microtask — OUTSIDE this handler — so the Supabase client can
        // finish its internal storage work (SecureStore write, ~7-8 s on
        // cold boot) before we issue the DB query. Without this deferral
        // the query sits in the client's internal queue for the entire
        // SecureStore flush time.
        setSession(session);
        clearTimeout(hardTimeout);
        markResolved();

        const userId = session.user.id;
        // setTimeout(0) yields back to the JS event loop so the Supabase
        // client completes its own async work before we hit the DB.
        // Identifica no RevenueCat IMEDIATAMENTE (fora do setTimeout) para
        // garantir que qualquer compra subsequente seja vinculada ao UUID
        // correto, e não a um $RCAnonymousID. logIn é idempotente.
        identifyUser(userId);

        setTimeout(async () => {
          if (!mounted) return;
          console.log('[AuthProvider] fetchProfile deferred start for:', userId);
          const userProfile = await fetchProfile(userId);
          if (mounted && !userProfile) {
            // Conta apagada (ex.: pelo /admin) com a sessão ainda salva no aparelho: o perfil nunca vem e a tela
            // ficava girando. Confere no servidor se a conta existe; se não existe, encerra a sessão local e o
            // app volta para o login. Falha de rede não derruba ninguém (getUser só erra com conta inválida).
            const { data: u, error: ue } = await supabase.auth.getUser();
            const gone = !u?.user && accountIsGone(ue);
            if (gone) {
              console.warn('[AuthProvider] conta não existe mais — encerrando a sessão local');
              await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
              return;
            }
          }
          if (mounted && userProfile) {
            // Pre-fetch the home greeting BEFORE setProfile so the API call is
            // already in-flight by the time HomeScreen mounts and its effect runs.
            prefetchGreeting(userProfile);
            setProfile(userProfile);
            // Tag o Sentry com o aluno — todo crash/breadcrumb daqui pra
            // frente vem com user.id + email + nome pra facilitar suporte.
            // Email/name vao como context PII (sendDefaultPii=false ainda
            // protege; setUser e explicit opt-in pra esses campos).
            Sentry.setUser({
              id: userProfile.id,
              email: userProfile.email,
              username: userProfile.name ?? undefined,
            });
          }
          // Salvar timezone do device para uso em crons e triggers server-side
          void (async () => {
            const tz = deviceTimezone();
            await supabase.from('charlotte_users').update({ timezone: tz }).eq('id', userId);
          })();
        }, 0);
      }
    );

    return () => {
      mounted = false;
      clearTimeout(hardTimeout);
      subscription.unsubscribe();
    };
  }, []);

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
  };

  const signUp = async (email: string, password: string, name: string) => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        // O trigger on_auth_user_created lê raw_user_meta_data->>'name'
        // e grava na tabela charlotte_users.
        data: { name },
        // Redirect back to the app after email confirmation
        emailRedirectTo: 'https://queizy.com/open',
      },
    });
    if (error) throw error;
    // E-mail "Sua conta no Queizy está pronta" na hora (o servidor decide se cabe e manda uma vez só).
    const token = data.session?.access_token;
    if (token) {
      fetch(`${API_BASE_URL_AUTH}/api/signup-welcome`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
    }
    return { session: data.session };
  };

  const signInWithSocial = async (provider: SocialProvider) => {
    const result = provider === 'apple' ? await signInWithApple() : await signInWithGoogle();
    if (result.name) {
      // A Apple só entrega o nome agora: recarrega o perfil para a recepção já chamar a pessoa pelo nome.
      const fresh = await fetchProfile(result.session.user.id).catch(() => null);
      if (fresh) setProfile(fresh);
    }
    if (result.isNew) {
      // Conta nova: mesma recepção do cadastro por e-mail (fala com o nome + e-mail "Sua conta está pronta").
      if (result.name) prefetchWelcomeVoice(result.name);
      fetch(`${API_BASE_URL_AUTH}/api/signup-welcome`, {
        method: 'POST', headers: { Authorization: `Bearer ${result.session.access_token}` },
      }).catch(() => {});
    }
    return result;
  };

  const signOut = async () => {
    signOutSocial();
    syncStreakWidget(null); // o widget da tela inicial não mostra a sequência de quem saiu
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    // Navigate immediately after sign-out so the user never sees the blank screen
    // that occurs between isAuthenticated becoming false and AuthGuard firing.
    router.replace('/(onboarding)' as any);
  };

  const refreshProfile = async () => {
    if (!session?.user) return;
    const updated = await fetchProfile(session.user.id);
    if (updated) setProfile(updated);
  };

  const resetPassword = async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: 'https://queizy.com/open',
    });
    if (error) throw error;
  };

  // Access granted if:
  //   (a) institutional user (admin-managed, bypasses paywall)
  //   (b) app subscriber: active or non-expired trial
  //   (c) brand-new user with no subscription yet (null) — grace until placement
  //       test completes and sets subscription_status = 'trial'
  const hasAccess = (() => {
    if (!profile) return false;
    // (a) Institutional: is_active não importa — acesso sempre garantido
    if (profile.is_institutional) return true;
    // (b) Sem assinatura ainda (null OU 'none'): degustação. O app abre normalmente, mas só o
    //     1º bloco da trilha dos 3 níveis fica livre (ver isTaster). O resto abre o paywall com
    //     o teste de 7 dias da loja.
    const noSub = !profile.subscription_status || profile.subscription_status === 'none';
    if (noSub) return true;
    // (c) Usuário inativo com assinatura = sem acesso
    if (!profile.is_active) return false;
    // 'cancelled' = auto-renew desligado mas acesso valido ate expires_at.
    // 'active'    = assinatura renovando normalmente.
    // Ambos dependem de expires_at estar no futuro — defesa local contra
    // webhook/sync atrasado.
    if (profile.subscription_status === 'active' || profile.subscription_status === 'cancelled') {
      if (profile.subscription_expires_at && new Date(profile.subscription_expires_at) < new Date()) {
        return false;
      }
      return true;
    }
    if (profile.subscription_status === 'trial') {
      if (!profile.trial_ends_at) return false;
      return new Date(profile.trial_ends_at) > new Date();
    }
    return false;
  })();

  const isTaster = !!profile && !profile.is_institutional
    && (!profile.subscription_status || profile.subscription_status === 'none');

  const mustChangePassword = profile?.must_change_password === true;

  const clearPasswordRecovery = () => setIsPasswordRecovery(false);

  return (
    <AuthContext.Provider value={{
      session,
      profile,
      isLoading,
      isAuthenticated: !!session,
      hasAccess,
      isTaster,
      mustChangePassword,
      isPasswordRecovery,
      clearPasswordRecovery,
      signIn,
      signUp,
      signInWithSocial,
      signOut,
      resetPassword,
      refreshProfile,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuthContext(): AuthContextType {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuthContext deve ser usado dentro de <AuthProvider>');
  return ctx;
}
