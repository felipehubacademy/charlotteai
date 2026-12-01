/**
 * lib/purchases.ts
 * RevenueCat integration layer.
 *
 * Responsabilidades:
 *  1. Inicializar o SDK com a API key correta por plataforma
 *  2. Identificar o usuário (login/logout)
 *  3. Buscar offerings (planos disponíveis)
 *  4. Comprar / restaurar compras
 *  5. Verificar entitlement "Premium" localmente
 *  6. Sincronizar status com Supabase após compra/restauração
 *
 * Product IDs (configurados no App Store Connect + RevenueCat):
 *   com.hubacademy.charlotte.monthly  — R$ 29,99/mês  · teste grátis de 7 dias na loja (desde 2026-10-14)
 *   com.hubacademy.charlotte.yearly   — R$ 199,99/ano · teste grátis de 7 dias na loja
 *   (Android: ids com o plano básico — monthly:monthly-plan e yearly:annual-plan)
 *
 * Entitlement ID: "Premium" (confirmado no dashboard RevenueCat 2026-08-21)
 * Offering ID:    "default"
 */

import Purchases, {
  PurchasesOffering,
  CustomerInfo,
  LOG_LEVEL,
} from 'react-native-purchases';
import { Platform } from 'react-native';
import { supabase } from '@/lib/supabase';
import Constants from 'expo-constants';

const API_BASE = (Constants.expoConfig?.extra?.apiBaseUrl as string) ?? 'https://charlotte.hubacademybr.com';

// ── API Keys ──────────────────────────────────────────────────────────────────
// Replace REVENUECAT_IOS_KEY and REVENUECAT_ANDROID_KEY with your actual keys
// from RevenueCat Dashboard → Project Settings → API Keys → Public app-specific keys
const RC_IOS_KEY     = 'appl_ZfuDMNvBXEVXSjWSAErBuiihcPv';
const RC_ANDROID_KEY = 'goog_hIkklVeoKyULqjSKpqojZUiZwVg';

export const ENTITLEMENT_ID = 'Premium';
export const PRODUCT_MONTHLY = 'com.hubacademy.charlotte.monthly';
export const PRODUCT_YEARLY  = 'com.hubacademy.charlotte.yearly';

// Minutos avulsos (consumíveis) — offering "minutes" no RevenueCat.
export const PRODUCT_MINUTES_10  = 'com.hubacademy.charlotte.minutes10';
export const PRODUCT_MINUTES_30  = 'com.hubacademy.charlotte.minutes30';
export const MINUTES_OFFERING_ID = 'minutes';
// Minutos que cada produto concede (espelha o webhook do RevenueCat).
export const MINUTES_BY_PRODUCT: Record<string, number> = {
  [PRODUCT_MINUTES_10]: 10,
  [PRODUCT_MINUTES_30]: 30,
};

// ── Init ──────────────────────────────────────────────────────────────────────
export function initPurchases() {
  const apiKey = Platform.OS === 'ios' ? RC_IOS_KEY : RC_ANDROID_KEY;
  Purchases.setLogLevel(LOG_LEVEL.ERROR);
  Purchases.configure({ apiKey });
}

// ── Identify user ─────────────────────────────────────────────────────────────
export async function identifyUser(userId: string) {
  try {
    console.log('[purchases] identifyUser START', userId);
    const r = await Purchases.logIn(userId);
    console.log('[purchases] identifyUser OK', {
      created: r.created,
      anonymous: r.customerInfo.originalAppUserId?.startsWith('$RCAnonymousID'),
      activeEntitlements: Object.keys(r.customerInfo.entitlements.active),
    });
  } catch (e) {
    console.warn('[purchases] identifyUser error:', e);
  }
}

export async function resetUser() {
  try {
    // Sem login na loja (anônimo), logOut só gera erro: pula.
    if (await Purchases.isAnonymous()) return;
    await Purchases.logOut();
  } catch (e) {
    console.warn('[purchases] resetUser error:', e);
  }
}

// ── Fetch current offering ────────────────────────────────────────────────────
export interface OfferingResult {
  offering: PurchasesOffering | null;
  errorMessage?: string;
  diagnostics?: string;
}

export async function getOfferingDetailed(): Promise<OfferingResult> {
  try {
    const offerings = await Purchases.getOfferings();
    const current = offerings.current;

    if (current && current.availablePackages.length > 0) {
      return { offering: current };
    }

    // Sem offering atual OU offering existe mas sem pacotes disponíveis
    const allOfferings = Object.keys(offerings.all);
    const diag = [
      `Platform: ${Platform.OS}`,
      `offerings.current: ${current ? current.identifier : 'null'}`,
      `offerings.all keys: [${allOfferings.join(', ')}]`,
      `current.packages: ${current?.availablePackages.length ?? 0}`,
    ].join(' | ');

    console.warn('[purchases] no current offering or no packages:', diag);

    return {
      offering: null,
      errorMessage: current
        ? 'Os produtos deste app ainda não estão prontos. Isso pode acontecer se os IAPs ainda não foram aprovados pela Apple ou se o Paid Apps Agreement não está ativo.'
        : 'Nenhuma oferta de plano disponível. Verifique se o RevenueCat está conectado ao App Store Connect.',
      diagnostics: diag,
    };
  } catch (e: any) {
    const raw = e?.message ?? e?.code ?? String(e);
    console.warn('[purchases] getOffering error:', e);
    return {
      offering: null,
      errorMessage: `Erro ao buscar planos: ${raw}`,
      diagnostics: raw,
    };
  }
}

// Legacy wrapper — mantém compatibilidade com callers existentes
export async function getOffering(): Promise<PurchasesOffering | null> {
  const r = await getOfferingDetailed();
  return r.offering;
}

// ── Listen for customer info updates (purchases, renewals, expirations) ─────
// Used in AuthProvider to sync local profile state immediately on purchase,
// independent of Supabase write / replication delay.
export function onCustomerInfoUpdate(cb: (info: CustomerInfo) => void): () => void {
  Purchases.addCustomerInfoUpdateListener(cb);
  return () => Purchases.removeCustomerInfoUpdateListener(cb);
}

// ── Check entitlement ─────────────────────────────────────────────────────────
export async function checkPremiumAccess(): Promise<boolean> {
  try {
    const info = await Purchases.getCustomerInfo();
    return !!info.entitlements.active[ENTITLEMENT_ID];
  } catch (e) {
    console.warn('[purchases] checkPremiumAccess error:', e);
    return false;
  }
}

// ── Purchase a package ────────────────────────────────────────────────────────
export async function purchasePackage(
  pkg: import('react-native-purchases').PurchasesPackage,
): Promise<{ success: boolean; customerInfo?: CustomerInfo; cancelled?: boolean; errorCode?: number }> {
  try {
    const { customerInfo } = await Purchases.purchasePackage(pkg);
    return { success: true, customerInfo };
  } catch (e: any) {
    if (e?.userCancelled) return { success: false, cancelled: true };
    // e?.code pode vir string ('7') ou number — normaliza
    const rawCode = e?.code;
    const errorCode = typeof rawCode === 'number' ? rawCode : Number(rawCode);
    return { success: false, errorCode: Number.isFinite(errorCode) ? errorCode : undefined };
  }
}

// ── Minutos avulsos (consumíveis) ─────────────────────────────────────────────
/** Pacotes de minutos do offering "minutes" (vazio se não configurado). */
export async function getMinutePacks(): Promise<import('react-native-purchases').PurchasesPackage[]> {
  try {
    const offerings = await Purchases.getOfferings();
    const off = offerings.all[MINUTES_OFFERING_ID];
    return off?.availablePackages ?? [];
  } catch (e) {
    console.warn('[purchases] getMinutePacks error:', e);
    return [];
  }
}

// ── Restore purchases ─────────────────────────────────────────────────────────
export interface RestoreResult {
  success: boolean;
  hasPremium: boolean;
  customerInfo?: CustomerInfo;
  errorCode?: number;
}

export async function restorePurchases(): Promise<RestoreResult> {
  try {
    const info = await Purchases.restorePurchases();
    return {
      success: true,
      hasPremium: !!info.entitlements.active[ENTITLEMENT_ID],
      customerInfo: info,
    };
  } catch (e: any) {
    const rawCode = e?.code;
    const errorCode = typeof rawCode === 'number' ? rawCode : Number(rawCode);
    return {
      success: false,
      hasPremium: false,
      errorCode: Number.isFinite(errorCode) ? errorCode : undefined,
    };
  }
}

// ── Manage subscription ───────────────────────────────────────────────────────
// Abre a tela nativa de gerenciamento de assinatura da loja (App Store /
// Google Play), onde o usuario pode cancelar/trocar o plano. Requisito da
// App Store 3.1.2 para apps de assinatura auto-renovavel. O cancelamento em si
// eh feito pela loja; o RevenueCat webhook + sync no foreground refletem o
// novo estado no app (status 'cancelled', acesso mantido ate expires_at).
export async function openManageSubscriptions(): Promise<{ ok: boolean }> {
  try {
    await Purchases.showManageSubscriptions();
    return { ok: true };
  } catch (e) {
    console.warn('[purchases] openManageSubscriptions error:', e);
    return { ok: false };
  }
}

// Em qual loja a assinatura ativa foi feita. A assinatura vale pela conta nas duas lojas, mas
// só dá para cancelar ou trocar de plano na loja da compra: no Android, uma assinatura da App
// Store não aparece no Google Play (e vice-versa). Fonte: entitlement do RevenueCat; sem ele,
// o id do produto gravado no perfil (o Play usa "produto:plano-base", a App Store não).
export type SubscriptionStore = 'app_store' | 'play_store' | 'web' | null;
export async function subscriptionStore(profileProduct?: string | null): Promise<SubscriptionStore> {
  if ((profileProduct ?? '').startsWith('web_')) return 'web';
  try {
    const info = await Purchases.getCustomerInfo();
    const store = info.entitlements.active[ENTITLEMENT_ID]?.store as string | undefined;
    if (store === 'APP_STORE' || store === 'MAC_APP_STORE') return 'app_store';
    if (store === 'PLAY_STORE') return 'play_store';
  } catch { /* sem RevenueCat: cai no id do produto */ }
  const p = profileProduct ?? '';
  if (!p) return null;
  return p.includes(':') ? 'play_store' : 'app_store';
}

// ── Sync to Supabase ──────────────────────────────────────────────────────────
// Called after purchase/restore and on app foreground — keeps DB in sync com RC.
// RevenueCat webhook também faz isso server-side, mas este é o sync client-side
// imediato para não depender do webhook.
//
// IMPORTANTE: respeita o grace period de novos usuários (status='none'/null/'trial'):
// quando RC não tem entitlement ativa, só força 'expired' se o user ANTES tinha
// status pago ('active'|'expired'|'cancelled'). Para novos que nunca pagaram,
// preserva o status atual (ex: 'none' durante placement test).
//
// Retorna: status final gravado (pra caller saber se houve force-expire).
export async function syncSubscriptionToSupabase(
  userId: string,
  customerInfo: CustomerInfo,
  opts?: { previousStatus?: string | null; previousProduct?: string | null },
): Promise<{ updated: boolean; hasPremium: boolean }> {
  // Defesa contra cache stale do RC: mesmo que entitlements.active diga que
  // está ativo, se latestExpirationDate ja passou, trata como expirado.
  // Isso fecha a brecha onde o SDK retorna dados em cache apos a expiracao.
  const entitlement = customerInfo.entitlements.active[ENTITLEMENT_ID];
  const rawActive = !!entitlement;
  const expiresAtRaw = customerInfo.latestExpirationDate;
  const expiredByDate = expiresAtRaw
    ? new Date(expiresAtRaw).getTime() < Date.now()
    : false;
  const hasPremium = rawActive && !expiredByDate;
  // User cancelou auto-renew mas ainda tem acesso ate expires_at.
  // RC sinaliza via willRenew=false na entitlement ativa.
  const willRenew = entitlement?.willRenew ?? true;
  const isCancelled = hasPremium && !willRenew;

  // Map product identifier to 'monthly' | 'yearly' | null.
  //
  // Android Google Play Billing v5+ retorna activeSubscriptions como
  // "productId:basePlanId" (ex: "com.hubacademy.charlotte.monthly:monthly").
  // iOS StoreKit retorna apenas "com.hubacademy.charlotte.monthly".
  //
  // Prioridade: entitlement.productIdentifier (geralmente limpo), depois
  // activeSubscriptions[0] com split(':') como fallback. Match por startsWith
  // pra cobrir qualquer variação futura do formato Android.
  const entitlementProduct =
    customerInfo.entitlements.active[ENTITLEMENT_ID]?.productIdentifier ?? null;
  const activeProductRaw = customerInfo.activeSubscriptions?.[0] ?? null;
  const activeProductNormalized = activeProductRaw?.split(':')[0] ?? null;
  const candidate = entitlementProduct ?? activeProductNormalized ?? '';
  const product: 'monthly' | 'yearly' | null =
    candidate.startsWith(PRODUCT_MONTHLY) ? 'monthly' :
    candidate.startsWith(PRODUCT_YEARLY)  ? 'yearly'  : null;

  // Grace period guard: se não tem premium E user nunca teve status pago,
  // preserva o status atual (evita sobrescrever 'none' → 'expired').
  const hadPaidStatus =
    opts?.previousStatus === 'active' ||
    opts?.previousStatus === 'expired' ||
    opts?.previousStatus === 'cancelled';

  if (!hasPremium && !hadPaidStatus) {
    return { updated: false, hasPremium: false };
  }
  // Assinatura pelo site (Asaas, produto 'web_*'): a loja não sabe dela. Sem compra na loja,
  // quem manda é o webhook do Asaas no servidor.
  if (!hasPremium && (opts?.previousProduct ?? '').startsWith('web_')) {
    return { updated: false, hasPremium: false };
  }

  // Quem grava a assinatura é o servidor, que confere direto na loja (a conta do aluno não aceita mais
  // essa mudança vinda do app). `product` segue calculado acima só para o retorno local.
  void product; void isCancelled;
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    const res = await fetch(`${API_BASE}/api/subscription/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    if (!res.ok) return { updated: false, hasPremium };
    const j = await res.json() as { verified?: boolean };
    return { updated: !!j.verified, hasPremium };
  } catch (e) {
    console.warn('[purchases] subscription sync error:', (e as Error).message);
    return { updated: false, hasPremium };
  }
}

// ── Teste grátis da loja ──────────────────────────────────────────────────────

const DAYS_PER_UNIT: Record<string, number> = { DAY: 1, WEEK: 7, MONTH: 30, YEAR: 365 };

/**
 * Dias de teste grátis a que a pessoa tem direito em cada pacote (id do produto → dias).
 * Android: a Play só devolve a oferta de teste para quem é elegível (defaultOption.freePhase).
 * iOS: introPrice com preço 0 + checagem de elegibilidade (quem já usou o teste no grupo não ganha de novo).
 * Pacote sem teste (ou sem direito) não aparece no resultado. Nunca lança exceção.
 */
export async function getTrialDays(
  pkgs: import('react-native-purchases').PurchasesPackage[],
): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  try {
    if (Platform.OS === 'android') {
      for (const p of pkgs) {
        const free = p.product.defaultOption?.freePhase;
        if (free) out[p.product.identifier] = free.billingPeriod.value * (DAYS_PER_UNIT[free.billingPeriod.unit] ?? 1);
      }
      return out;
    }
    const withIntro = pkgs.filter(p => p.product.introPrice && p.product.introPrice.price === 0);
    if (!withIntro.length) return out;
    const elig = await Purchases.checkTrialOrIntroductoryPriceEligibility(withIntro.map(p => p.product.identifier));
    for (const p of withIntro) {
      const st = elig[p.product.identifier]?.status;
      if (st !== Purchases.INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_ELIGIBLE) continue;
      const ip = p.product.introPrice!;
      out[p.product.identifier] = ip.periodNumberOfUnits * (DAYS_PER_UNIT[ip.periodUnit] ?? 1) * Math.max(1, ip.cycles);
    }
  } catch { /* sem teste: segue com o preço normal */ }
  return out;
}

