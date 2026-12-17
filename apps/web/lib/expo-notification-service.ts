// lib/expo-notification-service.ts
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { inQuietHours } from './push-quiet-hours';
import { pickWeekly, periodsFor, missionTexts, goalsFor, type MissionLevel } from '@/lib/missions';
import { aiFetch } from '@/lib/ai-models';
// Sends push notifications to React Native (Charlotte AI) via Expo Push API

import { randomUUID } from 'crypto';
import { notifyAdmins } from '@/lib/admin-push';
import { logOpenAIUsage } from './openai-usage';
import { allFriendPairs } from '@/lib/friends';
import { tasteDay, TASTE_DAYS } from '@/lib/taste';
import { readAll as dbReadAll, readIn as dbReadIn } from '@/lib/db-batch';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';
// Canal Android criado pelo app (hooks/usePushNotifications.ts, importância MAX).
// Sem channelId o Android usa o canal padrão. No iOS o campo é ignorado.
export const ANDROID_PUSH_CHANNEL = 'charlotte';

interface ExpoMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  sound: 'default';
  priority: 'high';
  channelId?: string;
}

// Ticket do Expo (resposta do envio, um por mensagem). status 'ok' traz o id
// usado depois para buscar o recibo de entrega (checkExpoReceipts).
interface ExpoTicket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: { error?: string };
}

// sendExpoPush guarda o ticket de cada mensagem aqui e logRnPushes o consome
// ao gravar a linha do log. Chave: token + título (os envios do scheduler
// rodam em paralelo no mesmo processo). Quem teve o token apagado por
// DeviceNotRegistered fica no segundo mapa, pela id do aluno.
const ticketByMessage = new Map<string, ExpoTicket>();
const deadTicketByUser = new Map<string, ExpoTicket>();
// Mensagens (mesma chave) com alguma cópia aceita pelo Expo em outro aparelho da conta. O registro ganha
// metadata.copy_ok, e o recibo de erro do aparelho principal não vira 'failed': o aluno recebeu pela
// cópia, e o limite de frequência precisa contar o envio (15/12: 3 pushes de engajamento no mesmo dia).
const copyOkByMessage = new Set<string>();
const ticketKey =(token: string, title: string) => `${token}\n${title}`;

// ── Message template (placeholder {name} replaced per user) ─────────────────
interface MsgTemplate { title: string; body: string }

// Trava das variantes escritas pela IA: o aluno estuda INGLÊS. Descarta a variante que fale em
// estudar português (ou outra língua), que perca o {name} ou que venha vazia (17/12: "estou aqui
// para praticar português com você" saiu para 42 alunos no lembrete diário).
const WRONG_SUBJECT = /portugu[eê]s|portuguese|espanhol|spanish|franc[eê]s|french/i;
function safeVariants(list: unknown): MsgTemplate[] {
  if (!Array.isArray(list)) return [];
  return list.filter((v: any): v is MsgTemplate =>
    !!v && typeof v.title === 'string' && typeof v.body === 'string'
    && v.title.trim() !== '' && v.body.includes('{name}')
    && !WRONG_SUBJECT.test(v.title) && !WRONG_SUBJECT.test(v.body));
}

// Generate a pool of N variant templates in a single GPT call.
// Uses {name} placeholder — replaced per user at send time.
async function generateTemplatePool(
  type: 'reminder' | 'praise',
  isNovice: boolean,
  hasStreak: boolean,
  count = 4,
): Promise<MsgTemplate[]> {
  const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
  const lang = isNovice ? 'Portuguese (Brazil)' : 'English';
  const streakNote = hasStreak
    ? (isNovice ? 'Muitos estudantes têm sequências em risco hoje.' : 'Many students have streaks at risk today.')
    : '';

    const promptReminder = `You are Charlotte, an AI English teacher. Write ${count} different push notification variants IN FIRST PERSON inviting students to practice today.
- Use {name} as placeholder for the student's first name
- Use {streak} as placeholder for streak days (e.g. "your {streak}-day streak")— only include if it adds value
- Language: ${lang}
- The student is a Brazilian learning ENGLISH. If you mention what they practice, it is English (in Portuguese: \"inglês\"). NEVER say they practice or learn Portuguese.
- Tone: warm, personal, gently motivating — like a friend checking in
- Write in FIRST PERSON as Charlotte ("I", "me", "my")
${streakNote ? `- Context: ${streakNote}` : ''}
- Title: 4-6 words max, use 1 relevant emoji (never use 🌈)
- Body: 1 sentence max (under 90 chars), include {name}, first person
- Example: "I saved a spot for you today, {name} — don't lose that {streak}-day streak!"
Return ONLY valid JSON: {"variants": [{"title": "...", "body": "..."}, ...]}`;

  const promptPraise = `You are Charlotte, a warm and encouraging English AI teacher. Write ${count} different push notification variants IN FIRST PERSON celebrating students who practiced today.
- Use {name} as placeholder for the student's first name
- Use {xp} as placeholder for XP earned today (e.g. "{xp} XP")
- Use {streak} as placeholder for streak days (e.g. "{streak}-day streak") — only include if it adds value
- Language: ${lang}
- The student is a Brazilian learning ENGLISH. If you mention what they practice, it is English (in Portuguese: \"inglês\"). NEVER say they practice or learn Portuguese.
- Tone: warm, personal, genuinely proud — like a teacher celebrating effort
- Write in FIRST PERSON as Charlotte ("I", "me", "my")
- Title: 4-6 words max, use 1 relevant emoji (never use 🌈)
- Body: 1 sentence max (under 90 chars), include {name}, mention {xp}, first person
- Example: "I loved our session today, {name} — {xp} XP and your {streak}-day streak is alive!"
Return ONLY valid JSON: {"variants": [{"title": "...", "body": "..."}, ...]}`;

  if (!OPENAI_API_KEY) return [];

  try {
    const res = await aiFetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: type === 'reminder' ? promptReminder : promptPraise }],
        temperature: 0.9,
        max_tokens: 400,
        response_format: { type: 'json_object' },
      }),
    });
    const json = await res.json();
    // Fire-and-forget usage logging so we can watch cost vs. value.
    if (json.usage) {
      logOpenAIUsage({
        userId: 'system:scheduler',
        endpoint: '/api/notifications/scheduler',
        model: 'gpt-4o-mini',
        promptTokens: json.usage.prompt_tokens ?? 0,
        completionTokens: json.usage.completion_tokens ?? 0,
      });
    }
    const parsed = JSON.parse(json.choices?.[0]?.message?.content ?? '{}');
    const sanitize = (s: string) => s.replace(/🌈/g, '✨');
    const ok = safeVariants(parsed.variants);
    if (ok.length > 0)
      return ok.map((v: MsgTemplate) => ({ title: sanitize(v.title), body: sanitize(v.body) }));
  } catch (e) {
    console.warn('⚠️ [Expo] GPT pool generation failed:', e);
  }
  return [];
}

// ── GPT pools for re-engagement (Level 3) ──────────────────────────────────
// Critical re-engagement types get a fresh GPT-generated pool per run so the
// copy stays varied and human-feeling. Hardcoded templates remain as
// fallback when GPT is disabled, fails, or returns an empty pool.
const GPT_ENGAGEMENT_TYPES = new Set<string>([
  'streak_saver',
  'level_imminent',
  'micro_checkin',
  'weekly_recap',
  'reengagement_7d',
  'reengagement_14d',
]);

// Cached once per dispatcher run (key = `${type}:${locale}`) to avoid
// regenerating for every user in the same batch.
let engagementGptCache = new Map<string, MsgTemplate[]>();

function getEngagementGptPool(type: string, isNovice: boolean): MsgTemplate[] | null {
  const key = `${type}:${isNovice ? 'pt' : 'en'}`;
  return engagementGptCache.get(key) ?? null;
}

function resetEngagementGptCache(): void {
  engagementGptCache = new Map();
}

async function generateEngagementGptPool(
  type: string,
  isNovice: boolean,
  count = 4,
): Promise<MsgTemplate[]> {
  const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
  if (!OPENAI_API_KEY) return [];

  const lang = isNovice ? 'Portuguese (Brazil)' : 'English';
  // Per-type intent — keeps the pool aligned with the push's emotional
  // register. {name}, {streak}, {xp}, {missingXp}, {milestone}, {days} are
  // available as placeholders for the renderer.
  const intents: Record<string, string> = {
    streak_saver:
      'The user built a multi-day streak and is about to break it tonight. Write 4 urgent-but-warm variants to save the streak. Mention {streak} as "{streak} days" / "{streak} dias".',
    level_imminent:
      'The user is fewer than 30 XP away from a meaningful milestone. Write 4 motivating, slightly competitive variants. Use {missingXp} and {milestone}.',
    micro_checkin:
      'A casual "Charlotte is here" check-in, like a thoughtful friend. Warm, 0% pushy. Keep it under 90 chars.',
    weekly_recap:
      'Sunday evening recap. Celebrate the user\'s week with {xp} XP and prompt next week. Warm, proud, hopeful.',
    reengagement_7d:
      'The user disappeared for 7 days. Gentle comeback invite, no guilt. Mention {xp} as "{xp} XP saved up". Short and kind.',
    reengagement_14d:
      'The user disappeared for 14 days. Warm last-call, no sales pressure. Remind them progress is preserved. Keep it personal.',
  };
  const intent = intents[type];
  if (!intent) return [];

  const prompt = `You are Charlotte, an AI English teacher. Write ${count} different push notification variants IN FIRST PERSON.
- Language: ${lang}
- The student is a Brazilian learning ENGLISH. If you mention what they practice, it is English (in Portuguese: \"inglês\"). NEVER say they practice or learn Portuguese.
- Tone: warm, personal, human — never pushy or robotic
- Title: 4-6 words, 1 relevant emoji
- Body: 1 sentence under 90 chars, include {name}, first person
- Context: ${intent}
Return ONLY valid JSON: {"variants": [{"title": "...", "body": "..."}, ...]}`;

  try {
    const res = await aiFetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.9,
        max_tokens: 400,
        response_format: { type: 'json_object' },
      }),
    });
    const json = await res.json();
    if (json.usage) {
      logOpenAIUsage({
        userId: 'system:scheduler',
        endpoint: '/api/notifications/scheduler',
        model: 'gpt-4o-mini',
        promptTokens: json.usage.prompt_tokens ?? 0,
        completionTokens: json.usage.completion_tokens ?? 0,
      });
    }
    const parsed = JSON.parse(json.choices?.[0]?.message?.content ?? '{}');
    const ok = safeVariants(parsed.variants);
    if (ok.length > 0) return ok;
  } catch (e) {
    console.warn(`⚠️ [Engagement] GPT pool generation failed (${type}):`, e);
  }
  return [];
}

// Called by the dispatcher once per run, AFTER signal detection, BEFORE
// rendering. Figures out which GPT types are actually needed this run
// (based on plans), generates in parallel, stores in the module-level cache
// so pickReengTemplate can read via getEngagementGptPool().
async function warmEngagementGptPools(types: { type: string; needsPt: boolean; needsEn: boolean }[]): Promise<void> {
  resetEngagementGptCache();
  const jobs: Promise<void>[] = [];
  for (const { type, needsPt, needsEn } of types) {
    if (!GPT_ENGAGEMENT_TYPES.has(type)) continue;
    if (needsPt) {
      jobs.push(generateEngagementGptPool(type, true).then(pool => {
        if (pool.length) engagementGptCache.set(`${type}:pt`, pool);
      }));
    }
    if (needsEn) {
      jobs.push(generateEngagementGptPool(type, false).then(pool => {
        if (pool.length) engagementGptCache.set(`${type}:en`, pool);
      }));
    }
  }
  await Promise.allSettled(jobs);
}

// Renders a streak count with the correct unit + plural for the locale.
// Keeps templates grammatical for both streak=1 and streak>1 without
// requiring verb-agreement gymnastics per variant.
function streakDaysLabel(n: number, isNovice: boolean): string {
  if (isNovice) return n === 1 ? '1 dia' : `${n} dias`;
  return n === 1 ? '1 day' : `${n} days`;
}

// Stable hash for a template (ignoring placeholders) so we can recognise
// the same variant across users and avoid repeating it to the same user.
function variantHash(tpl: MsgTemplate): string {
  const raw = `${tpl.title}|${tpl.body}`;
  // Tiny non-crypto FNV-1a — plenty to distinguish a handful of pool variants.
  let h = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h.toString(16);
}

// Pick a template, excluding any whose hash already appeared in the user's
// recent history (novelty decay), then substitute {name}/{xp}/{streak}.
// Returns both the rendered message and the variant hash so the caller can
// log which variant was sent.
function pickTemplate(
  pool: MsgTemplate[],
  fallback: MsgTemplate,
  firstName: string,
  xp?: number,
  streak?: number,
  excludeHashes: Set<string> = new Set(),
): { msg: MsgTemplate; hash: string } {
  const hasStreak = streak != null && streak > 0;
  // Se não há streak, descarta variantes que contêm {streak} para evitar "-day streak"
  const streakSafe = hasStreak ? pool : pool.filter(t => !t.title.includes('{streak}') && !t.body.includes('{streak}'));
  const base    = streakSafe.length > 0 ? streakSafe : pool;
  const eligible = base.filter(t => !excludeHashes.has(variantHash(t)));
  const source  = eligible.length > 0 ? eligible : (base.length > 0 ? base : [fallback]);
  const tpl     = source[Math.floor(Math.random() * source.length)];
  const replace = (s: string) => s
    .replace(/\{name\}/g, firstName)
    .replace(/\{xp\}/g, xp != null ? String(xp) : '')
    .replace(/\{streak\}/g, hasStreak ? String(streak) : '');
  return {
    msg: { title: replace(tpl.title), body: replace(tpl.body) },
    hash: variantHash(tpl),
  };
}

// ── Timezone helpers ────────────────────────────────────────────────────────
// Users set charlotte_users.timezone when the app foregrounds
// (AuthProvider.tsx calls deviceTimezone() → IANA zone string). NULL means
// the user has not opened the app yet — default to Sao Paulo so the existing
// Brazil-heavy base is never silently dropped.
const DEFAULT_TZ = 'America/Sao_Paulo';

/** YYYY-MM-DD no fuso especificado — usado para comparar com last_practice_date. */
function localDateForTz(tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz || DEFAULT_TZ }).format(new Date());
}

function localHourInTz(utc: Date, tz: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hour12: false })
      .formatToParts(utc);
    const h = parts.find(p => p.type === 'hour')?.value ?? '0';
    const n = parseInt(h, 10);
    return Number.isFinite(n) ? n % 24 : 0;
  } catch {
    return localHourInTz(utc, DEFAULT_TZ);
  }
}

function localDayInTz(utc: Date, tz: string): number {
  try {
    // 'en-US' weekday short: Mon, Tue, Wed, Thu, Fri, Sat, Sun
    const wd = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(utc);
    return { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[wd] ?? 0;
  } catch {
    return localDayInTz(utc, DEFAULT_TZ);
  }
}

// Filter users (with optional timezone field) to those whose local hour
// matches targetHour right now. If targetDayOfWeek is supplied, also check
// that the user's local weekday matches (used by weekly_challenge).
function usersAtLocalHour<T extends { id: string; timezone?: string | null }>(
  users: T[],
  targetHour: number,
  targetDayOfWeek?: number,
): T[] {
  const now = new Date();
  return users.filter(u => {
    const tz = u.timezone || DEFAULT_TZ;
    if (localHourInTz(now, tz) !== targetHour) return false;
    if (targetDayOfWeek != null && localDayInTz(now, tz) !== targetDayOfWeek) return false;
    return true;
  });
}

// ── Log / frequency-cap / novelty-decay helpers ─────────────────────────────
// All three share the notifications.notification_logs table (see
// supabase/migrations/20260423_extend_notification_logs_for_rn.sql).

interface NotificationType {
  id:
    // Core daily pipeline
    | 'streak_reminder' | 'daily_reminder' | 'charlotte_message'
    | 'xp_milestone' | 'goal_reminder' | 'weekly_challenge'
    // Prevention (Camada 1)
    | 'streak_saver' | 'streak_milestone_ahead' | 'level_imminent'
    | 'micro_checkin' | 'cadence_drop' | 'weekly_recap' | 'charlotte_checkin'
    // Revenue
    | 'trial_ending_72h' | 'trial_ending_24h' | 'sub_expired_1d'
    // Assinatura pelo site (avisos transacionais: fim do teste, cobrança recusada)
    | 'web_sub_notice'
    // Winback
    | 'streak_broken'
    | 'reengagement_3d' | 'reengagement_7d' | 'reengagement_14d' | 'reengagement_30d'
    // Estudar junto (duplas)
    | 'buddy_rivalry'
    // Degustação (conta sem plano): fluxo próprio, sendTastePushes
    | 'taste_daily' | 'taste_nudge' | 'taste_ended' | 'taste_offer'
    // Ranking da semana: sendRankingPushes
    | 'rank_up' | 'rank_lost' | 'rank_threat' | 'rank_week_won'
    // Fim do teste antigo (lib/legacy-trial.ts)
    | 'legacy_trial_ended';
}

// Max sends per user per UTC day, per type. For core types 1/day is a safety
// net (the cron fires once a day). For re-engagement types, 1/day is the
// intent — the dispatcher picks ONE signal and emits it. xp_milestone is the
// exception because a user can legitimately hit multiple milestones per day.
const FREQUENCY_CAP: Record<NotificationType['id'], number> = {
  streak_reminder:        1,
  daily_reminder:         1,
  charlotte_message:      1,
  xp_milestone:           3,
  goal_reminder:          1,
  weekly_challenge:       1,
  streak_saver:           1,
  streak_milestone_ahead: 1,
  level_imminent:         1,
  micro_checkin:          1,
  cadence_drop:           1,
  weekly_recap:           1,
  charlotte_checkin:      1,
  trial_ending_72h:       1,
  trial_ending_24h:       1,
  sub_expired_1d:         1,
  web_sub_notice:         5,
  streak_broken:          1,
  reengagement_3d:        1,
  reengagement_7d:        1,
  reengagement_14d:       1,
  reengagement_30d:       1,
  buddy_rivalry:          1,
  taste_daily:            1,
  taste_nudge:            1,
  taste_ended:            1,
  taste_offer:            1,
  rank_up:                1,
  rank_lost:              1,
  rank_threat:            1,
  rank_week_won:          1,
  legacy_trial_ended:     1,
};

// Re-engagement types are mutually exclusive: the dispatcher picks AT MOST
// ONE per user per day. This set lets filterWeeklyEngagementCap short-circuit
// when the user already got ANY re-engagement push today/this week.
const ENGAGEMENT_TYPES = new Set<NotificationType['id']>([
  'streak_saver', 'streak_milestone_ahead', 'level_imminent',
  'micro_checkin', 'cadence_drop', 'weekly_recap', 'charlotte_checkin',
  'trial_ending_72h', 'trial_ending_24h', 'sub_expired_1d',
  'streak_broken',
  'reengagement_3d', 'reengagement_7d', 'reengagement_14d', 'reengagement_30d',
]);

// How many of the user's most recent variants to exclude when picking a
// template (novelty decay). 3 = "don't repeat the last 3 we sent them".
const NOVELTY_WINDOW = 3;

// Returns the set of userIds that have already received `type` today and
// should be skipped. Single round-trip for the whole send batch.
// ── Leitura do banco em lotes (lib/db-batch) ─────────────────────────────────
// Os pushes de engajamento ficaram parados de 27/10 a 06/11/2026: a lista de ids passou do limite
// do endereço e o erro era ignorado, como se não houvesse ninguém. Qualquer erro de leitura aqui
// avisa a gestão e interrompe o envio.
const queryAlerted = new Set<string>();

async function pushQueryFailed(label: string, message: string): Promise<void> {
  console.error(`❌ [Expo] leitura falhou (${label}):`, message);
  if (queryAlerted.has(label)) return;
  queryAlerted.add(label);
  await notifyAdmins({
    title: 'Pushes para os alunos não saíram',
    body: `A leitura do banco para os pushes falhou (${label}: ${message}). Esse envio foi interrompido.`.slice(0, 300),
    url: '/admin/notifications', tag: `push-query-${label}`, category: 'pushes',
  }).catch(e => console.warn('[Expo] alerta da gestão falhou:', e));
}

const readAll = <T = any>(label: string, build: () => any) => dbReadAll<T>(label, build, pushQueryFailed);
const readIn = <T = any>(label: string, ids: readonly string[], build: (chunk: string[]) => any) => dbReadIn<T>(label, ids, build, pushQueryFailed);

// Leitura pesada com novas tentativas: o banco ocupado na virada da hora já estourou o limite de 8 s da API
// (engajamento das 12h de 06/12/2026). Até 2 novas tentativas, com pausa; a gestão só é avisada se a
// última também falhar.
const RETRY_WAIT_MS = [3000, 8000];
async function readAllRetry<T = any>(label: string, build: () => any): Promise<T[]> {
  for (let attempt = 0; ; attempt++) {
    const last = attempt >= RETRY_WAIT_MS.length;
    try {
      return await dbReadAll<T>(label, build, last ? pushQueryFailed : undefined);
    } catch (e) {
      if (last) throw e;
      console.warn(`[Expo] leitura falhou (${label}), nova tentativa ${attempt + 1} de ${RETRY_WAIT_MS.length}:`, e instanceof Error ? e.message : e);
      await new Promise(r => setTimeout(r, RETRY_WAIT_MS[attempt]));
    }
  }
}

// Fatia da base nesta chamada (scheduler): com base grande, cada rodada de hora em hora é dividida em
// várias chamadas, cada uma com seus 120 s. A fatia sai de um hash do id do aluno (public.push_shard_of).
export type PushShard = { i: number; n: number };
const ALL: PushShard = { i: 0, n: 1 };
const shardArgs = (s: PushShard) => ({ p_shard: s.i, p_shards: s.n });

async function filterFrequencyCap(
  supabase: any,
  userIds: string[],
  type: NotificationType['id'],
): Promise<string[]> {
  if (!userIds.length) return userIds;
  // Degustação (conta sem plano): só recebe o fluxo próprio (lib/taste-push.ts). Os avisos genéricos
  // ("sua sequência", "última chance hoje"…) chamavam para um conteúdo que ela não tem.
  // O ranking vale para todos, inclusive a degustação: é motivo para voltar mesmo sem assinatura.
  if (!String(type).startsWith('taste_') && !String(type).startsWith('rank_')) {
    const tasters = await readIn<{ id: string }>('degustação', userIds, chunk => supabase.from('charlotte_users').select('id')
      .in('id', chunk).or('subscription_status.is.null,subscription_status.eq.none').not('is_institutional', 'is', true).order('id'));
    const skip = new Set(tasters.map(t => String(t.id)));
    if (skip.size) userIds = userIds.filter(uid => !skip.has(String(uid)));
    if (!userIds.length) return userIds;
  }
  const cap = FREQUENCY_CAP[type];
  // Janela de 20 h, e não de 24 h nem de meia-noite UTC. Meia-noite UTC cai no meio do dia de quem está nas
  // Américas e deixava sair dois no mesmo dia. 24 h exatas barravam o envio do dia seguinte na mesma hora:
  // em 06/11 o lembrete diário conferiu o limite às 11h01m09s, e o de 05/11 tinha sido gravado às 11h01m38s.
  // Ficaram 826 de 829 alunos sem lembrete. Envios diários saem sempre na mesma hora local, então 20 h
  // seguram a repetição no mesmo dia sem pegar o dia seguinte.
  const since24hAgo = new Date(Date.now() - 20 * 60 * 60 * 1000);

  const data = await readIn<{ user_id: string }>(`limite ${type}`, userIds, chunk => supabase
    .from('notification_logs')
    .select('id, user_id')
    .in('user_id', chunk)
    .eq('notification_type', type)
    .eq('status', 'sent')
    .gte('created_at', since24hAgo.toISOString())
    .order('id'));

  const counts = new Map<string, number>();
  for (const row of data) {
    counts.set(row.user_id, (counts.get(row.user_id) ?? 0) + 1);
  }
  return userIds.filter(uid => (counts.get(uid) ?? 0) < cap);
}

// Recent variant hashes per user, for pickTemplate's exclude list.
async function fetchRecentVariantHashes(
  supabase: any,
  userIds: string[],
  type: NotificationType['id'],
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  if (!userIds.length) return out;
  // Last 14 days is more than enough — templates refresh daily via GPT
  // anyway, so older hashes are unlikely to reappear.
  const since = new Date(Date.now() - 14 * 86400 * 1000).toISOString();
  const data = await readIn<any>(`variações ${type}`, userIds, chunk => supabase
    .from('notification_logs')
    .select('id, user_id, metadata, created_at')
    .in('user_id', chunk)
    .eq('notification_type', type)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .order('id'));
  for (const row of data) {
    const hash = row.metadata?.variant_hash;
    if (!hash) continue;
    const set = out.get(row.user_id) ?? new Set<string>();
    if (set.size < NOVELTY_WINDOW) set.add(hash);
    out.set(row.user_id, set);
  }
  return out;
}

// One row per (user, send attempt). Written after sendExpoPush returns.
// Grava a plataforma real do aparelho (charlotte_users.app_platform) e o
// ticket do Expo: ok → metadata.ticket_id (o recibo vem depois, em
// checkExpoReceipts); erro → status 'failed' com o código em error_message.
async function logRnPushes(
  supabase: any,
  rows: Array<{
    userId: string;
    type: NotificationType['id'];
    variantHash?: string;
    platform?: string;
    status?: 'sent' | 'failed';
    title?: string;
    body?: string;
    errorMessage?: string;
  }>,
): Promise<void> {
  if (!rows.length) return;
  const devices = new Map<string, { token: string | null; platform: string | null }>();
  try {
    const data = await readIn<any>('registro do envio', [...new Set(rows.map(r => r.userId))], chunk => supabase
      .from('charlotte_users')
      .select('id, expo_push_token, app_platform')
      .in('id', chunk)
      .order('id'));
    for (const u of data) {
      devices.set(String(u.id), { token: u.expo_push_token ?? null, platform: u.app_platform ?? null });
    }
  } catch (e) {
    console.warn('⚠️ [Expo] notification_logs device lookup error:', e);
  }
  // Generate ids client-side — the public.notification_logs view path does
  // not always propagate the underlying gen_random_uuid() default on insert.
  const payload = rows.map(r => {
    const dev = devices.get(String(r.userId));
    const platform = r.platform ?? (dev?.platform === 'ios' || dev?.platform === 'android' ? dev.platform : null);
    let ticket: ExpoTicket | undefined = deadTicketByUser.get(String(r.userId));
    let copyOk = false;
    if (ticket) {
      deadTicketByUser.delete(String(r.userId));
    } else if (dev?.token && r.title != null) {
      const key = ticketKey(dev.token, r.title);
      ticket = ticketByMessage.get(key);
      ticketByMessage.delete(key);
      copyOk = copyOkByMessage.delete(key);
    }
    const metadata: Record<string, unknown> = {};
    if (r.variantHash) metadata.variant_hash = r.variantHash;
    if (copyOk) metadata.copy_ok = true;
    if (ticket?.status === 'ok' && ticket.id) {
      metadata.ticket_id = ticket.id;
      if (dev?.token) metadata.push_token = dev.token; // para apagar o token se o recibo vier DeviceNotRegistered
    }
    const ticketError = ticket?.status === 'error' ? (ticket.details?.error ?? ticket.message ?? 'unknown') : null;
    return {
      id:                 randomUUID(),
      user_id:            r.userId,
      notification_type:  r.type,
      status:             r.status ?? (ticketError ? 'failed' : 'sent'),
      message_title:      r.title ?? null,
      message_body:       r.body ?? null,
      platform,
      error_message:      r.errorMessage ?? ticketError,
      metadata:           Object.keys(metadata).length ? metadata : null,
    };
  });
  // Em partes de 500: um insert com dezenas de milhares de linhas passa do limite da requisição.
  for (let i = 0; i < payload.length; i += 500) {
    const { error } = await supabase
      .from('notification_logs')
      .insert(payload.slice(i, i + 500));
    if (error) {
      console.warn('⚠️ [Expo] notification_logs insert error:', error.message);
      // Sem o registro, o limite por dia não enxerga o envio e o aluno pode receber de novo.
      if (!queryAlerted.has('registro')) {
        queryAlerted.add('registro');
        await notifyAdmins({
          title: 'Pushes saíram sem registro',
          body: `O registro de ${payload.length} pushes enviados falhou (${error.message}). Risco de push repetido na próxima hora.`.slice(0, 300),
          url: '/admin/notifications', tag: 'push-log-failed', category: 'pushes',
        }).catch(() => {});
      }
    }
  }
}

// Repetir um lote só é seguro quando o Expo com certeza não processou o pedido: resposta 429/5xx, ou a
// conexão nem abriu. Tempo esgotado ou conexão caída no meio podem ter chegado ao Expo, e o lote repetido
// sai em dobro para o aluno. Nesses casos o lote fica como falho (a gestão recebe o alerta).
const RESEND_SAFE_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);
function safeToResend(e: unknown): boolean {
  if (e instanceof Error && /^HTTP (429|5\d\d)$/.test(e.message)) return true;
  const code = (e as any)?.cause?.code ?? (e as any)?.code;
  return typeof code === 'string' && RESEND_SAFE_CODES.has(code);
}

// ── Core send function ───────────────────────────────────────────────────────
async function sendExpoPush(
  messages: ExpoMessage[],
  supabase?: any,
): Promise<{ sent: number; errors: number }> {
  if (messages.length === 0) return { sent: 0, errors: 0 };
  const total = messages.length;

  // Outros aparelhos da mesma conta (charlotte.push_devices): cada mensagem sai também para eles.
  // As cópias não entram na contagem nem no registro: o registro e o limite de frequência seguem
  // por aluno, pelo aparelho principal (expo_push_token).
  // Cópia → token principal da mesma mensagem.
  const copies = new Map<ExpoMessage, string>();
  if (supabase) {
    try {
      const primaries = [...new Set(messages.map(m => m.to).filter(Boolean))];
      const extraByPrimary = new Map<string, string[]>();
      // Em lotes de tokens e paginado (a resposta para em 1.000 linhas).
      const rows = await readIn<{ primary_token: string; token: string }>('aparelhos extras', primaries, chunk => supabase
        .rpc('push_extra_devices', { p_tokens: chunk })
        .order('primary_token')
        .order('token'));
      for (const r of rows) {
        const list = extraByPrimary.get(r.primary_token) ?? [];
        list.push(r.token);
        extraByPrimary.set(r.primary_token, list);
      }
      if (extraByPrimary.size) {
        const extra: ExpoMessage[] = [];
        for (const m of messages) {
          for (const token of extraByPrimary.get(m.to) ?? []) {
            const copy = { ...m, to: token };
            copies.set(copy, m.to);
            extra.push(copy);
          }
        }
        messages = [...messages, ...extra];
      }
    } catch (e) {
      // Sem a lista, o push sai só para o aparelho principal, como antes.
      console.warn('[Expo] outros aparelhos da conta não carregaram:', e);
    }
  }

  let sent = 0;
  let errors = 0;
  const BATCH_SIZE = 100;
  const invalidTokens: string[] = [];
  // Mensagens que nunca foram logadas não podem acumular para sempre.
  if (ticketByMessage.size > 20000) ticketByMessage.clear();
  if (deadTicketByUser.size > 20000) deadTicketByUser.clear();
  if (copyOkByMessage.size > 20000) copyOkByMessage.clear();
  // Cópias aceitas pelo Expo, pela chave da mensagem principal: se o principal falhar e uma cópia sair,
  // o aluno recebeu, e o registro precisa dizer 'sent' para o limite de frequência não mandar de novo.
  const copyAccepted = new Set<string>();
  const keep = (m: ExpoMessage | undefined, t: ExpoTicket) => {
    if (!m?.to) return;
    const primary = copies.get(m);
    if (primary === undefined) ticketByMessage.set(ticketKey(m.to, m.title), t);
    else if (t.status === 'ok') copyAccepted.add(ticketKey(primary, m.title));
  };

  // Lote que caiu inteiro (rede, tempo esgotado, Expo fora): conta para o alerta da gestão.
  let lostInRequest = 0;
  let lastRequestError = '';
  const sendBatch = async (batch: ExpoMessage[]) => {
    try {
      // Até 3 tentativas: falha de rede, tempo esgotado, 429 ou 5xx do Expo costumam passar em segundos.
      let result: any = null;
      let httpStatus = 0;
      // Se um lote já caiu de vez, o Expo está fora: os seguintes tentam uma vez só, para não estourar o tempo.
      const waits = lostInRequest ? [0] : [0, 3000, 8000];
      for (const [n, waitMs] of waits.entries()) {
        if (waitMs) await new Promise(r => setTimeout(r, waitMs));
        try {
          const response = await fetch(EXPO_PUSH_URL, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Accept': 'application/json',
            },
            body: JSON.stringify(batch.map(m => ({ channelId: ANDROID_PUSH_CHANNEL, ...m }))),
            signal: AbortSignal.timeout(15000),
          });
          httpStatus = response.status;
          if (response.status === 429 || response.status >= 500) throw new Error(`HTTP ${response.status}`);
          result = await response.json();
          break;
        } catch (e) {
          lastRequestError = e instanceof Error ? e.message : String(e);
          if (n === waits.length - 1 || !safeToResend(e)) throw e;
        }
      }
      // Requisição inteira recusada (ex.: tokens de projetos diferentes):
      // o Expo responde só com `errors`, sem um ticket por mensagem.
      if (!Array.isArray(result?.data)) {
        const msg = result?.errors?.[0]?.code ?? result?.errors?.[0]?.message ?? `HTTP ${httpStatus}`;
        console.error(`❌ [Expo] batch rejected: ${msg}`);
        errors += batch.filter(m => !copies.has(m)).length;
        batch.forEach(m => keep(m, { status: 'error', message: String(msg) }));
        return;
      }
      const items = result.data;
      // Per-token accounting — Expo returns one status entry per message
      // in the same order as the request batch.
      items.forEach((r: any, idx: number) => {
        keep(batch[idx], r);
        const isCopy = copies.has(batch[idx]);
        if (r.status === 'ok') {
          if (!isCopy) sent += 1;
        } else {
          if (!isCopy) errors += 1;
          const token = batch[idx]?.to ?? '';
          const details = r.details ? ` details=${JSON.stringify(r.details)}` : '';
          console.error(`❌ [Expo] token=${token.slice(0, 30)} error="${r.message ?? 'unknown'}"${details}`);
          // Collect tokens for users who uninstalled or revoked credentials —
          // these are gone for good, drop them from the DB.
          if (r.details?.error === 'DeviceNotRegistered' && token) {
            invalidTokens.push(token);
          }
        }
      });
    } catch (e) {
      console.error('❌ Expo Push batch error:', e);
      const primaries = batch.filter(m => !copies.has(m)).length;
      errors += primaries;
      lostInRequest += primaries;
      batch.forEach(m => keep(m, { status: 'error', message: `request_failed: ${lastRequestError}`.slice(0, 200) }));
    }
  };
  // Lotes de 100 (limite do Expo), 4 em paralelo: com dezenas de milhares de pushes na mesma hora,
  // um lote por vez não caberia nos 120 s da rodada. O Expo aceita 600 por segundo por projeto.
  const batches: ExpoMessage[][] = [];
  for (let i = 0; i < messages.length; i += BATCH_SIZE) batches.push(messages.slice(i, i + BATCH_SIZE));
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, batches.length) }, async () => {
    while (next < batches.length) await sendBatch(batches[next++]);
  }));
  // Principal falhou e alguma cópia saiu: registra como enviado, sem ticket (o recibo da cópia não diz
  // nada sobre o token principal, e um DeviceNotRegistered dela apagaria o token errado).
  for (const key of copyAccepted) {
    if (ticketByMessage.get(key)?.status === 'error') ticketByMessage.set(key, { status: 'ok' });
    copyOkByMessage.add(key);
  }
  if (lostInRequest > 0) {
    await notifyAdmins({
      title: 'Pushes para os alunos não saíram',
      body: `${lostInRequest} de ${total} pushes falharam no envio, mesmo depois de 3 tentativas (${lastRequestError}). Exemplo: "${messages[0]?.title ?? ''}".`.slice(0, 300),
      url: '/admin/notifications', tag: 'push-failed', category: 'pushes',
    }).catch(e => console.warn('[Expo] alerta da gestão falhou:', e));
  }

  // Token cleanup — null out dead tokens so we stop trying to send to them.
  if (supabase && invalidTokens.length > 0) {
    // Aparelhos extras mortos saem da lista da conta (o principal sai pelo gatilho ao zerar o token).
    const { error: forgetErr } = await supabase.rpc('push_forget_devices', { p_tokens: invalidTokens });
    if (forgetErr) console.warn('[Expo] limpeza dos aparelhos extras falhou:', forgetErr.message);
    try {
      const { data: cleared, error } = await supabase
        .from('charlotte_users')
        .update({ expo_push_token: null })
        .in('expo_push_token', invalidTokens)
        .select('id');
      if (error) {
        console.warn('⚠️ [Expo] token cleanup error:', error.message);
      } else {
        // O token sumiu do cadastro: logRnPushes acha o ticket pela id do aluno.
        for (const u of (cleared ?? []) as any[]) {
          deadTicketByUser.set(String(u.id), { status: 'error', message: 'DeviceNotRegistered', details: { error: 'DeviceNotRegistered' } });
        }
        console.log(`🧹 [Expo] Cleared ${invalidTokens.length} dead token(s)`);
      }
    } catch (e) {
      console.warn('⚠️ [Expo] token cleanup exception:', e);
    }
  }

  return { sent, errors };
}

// ── Recibos de entrega ───────────────────────────────────────────────────────
// O ticket só diz que o Expo aceitou a mensagem; a entrega à Apple/Google sai
// no recibo, que fica pronto em alguns minutos e some depois de ~24 h. Roda de
// hora em hora (scheduler): pega os envios de 15 min a 24 h atrás ainda sem
// recibo. ok → metadata.delivery = 'delivered' (status segue 'sent', que é o
// que o limite de frequência e o /admin contam); erro → status 'failed',
// metadata.delivery = 'error' e o código em error_message. DeviceNotRegistered
// também apaga o token do aluno, se ainda for o mesmo.
// Aparelho cujos últimos 3 recibos vieram DeveloperError (token de outra build ou credencial que não
// bate) nunca entrega e, como principal, fazia o envio virar 'failed' e sair de novo. Sai da conta: o
// gatilho push_token_takeover promove o aparelho visto mais recentemente. Se muitos tokens derem
// DeveloperError na mesma rodada, o problema é a credencial do projeto: não apaga nada e avisa a gestão.
const DEV_ERROR_STREAK = 3;
async function dropDeveloperErrorTokens(supabase: any, tokens: Map<string, string>, checked: number): Promise<void> {
  if (!tokens.size) return;
  if (tokens.size > Math.max(5, checked * 0.05)) {
    await notifyAdmins({
      title: 'Pushes com DeveloperError',
      body: `${tokens.size} aparelhos voltaram DeveloperError na mesma rodada de recibos. Pode ser a credencial da Apple ou do Google no Expo. Nenhum aparelho foi removido.`,
      url: '/admin/notifications', tag: 'push-developer-error', category: 'pushes',
    }).catch(() => {});
    return;
  }
  for (const [token, userId] of tokens) {
    try {
      const { data, error } = await supabase
        .from('notification_logs')
        .select('id, metadata')
        .eq('user_id', userId)
        .eq('metadata->>push_token', token)
        .not('metadata->>delivery', 'is', null)
        .order('created_at', { ascending: false })
        .limit(DEV_ERROR_STREAK);
      if (error || !data || data.length < DEV_ERROR_STREAK) continue;
      if (!data.every((l: any) => l.metadata?.delivery_error === 'DeveloperError')) continue;
      // Só se ainda for o principal do mesmo aluno (o token pode ter passado para outra conta). O gatilho
      // tira o aparelho da lista da conta. Se já não for o principal, fica como está: só o principal tem recibo.
      const { data: cleared } = await supabase
        .from('charlotte_users')
        .update({ expo_push_token: null })
        .eq('id', userId)
        .eq('expo_push_token', token)
        .select('id');
      if (cleared?.length) console.log(`[Expo] aparelho com ${DEV_ERROR_STREAK} DeveloperError seguidos removido (aluno ${userId})`);
    } catch (e) {
      console.warn('[Expo] limpeza de DeveloperError falhou:', e);
    }
  }
}

export async function checkExpoReceipts(): Promise<{ checked: number; delivered: number; failed: number }> {
  const out = { checked: 0, delivered: 0, failed: 0 };
  try {
    const supabase = getSupabaseAdmin();
    const from = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const to = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    // Todos os pendentes, os mais antigos primeiro (o recibo some em ~24 h). Antes era .limit(5000), que na
    // prática parava em 1.000 linhas: com mais de 1.000 pushes por dia, parte nunca era conferida.
    const pending = await readAll<{ id: string; user_id: string; metadata: Record<string, any> }>('recibos', () => supabase
      .from('notification_logs')
      .select('id, user_id, metadata')
      .eq('status', 'sent')
      .gte('created_at', from)
      .lte('created_at', to)
      .not('metadata->>ticket_id', 'is', null)
      .is('metadata->>delivery', null)
      .order('created_at')
      .order('id'));
    const started = Date.now();
    const deadTokens: { userId: string; token: string }[] = [];
    const devErrTokens = new Map<string, string>(); // token → aluno, recibo DeveloperError nesta rodada

    for (let i = 0; i < pending.length; i += 1000) { // limite do Expo por requisição
      if (Date.now() - started > 70_000) break; // o resto fica para a próxima hora (os mais antigos já foram)
      const chunk = pending.slice(i, i + 1000);
      let receipts: Record<string, ExpoTicket> = {};
      try {
        const resp = await fetch(EXPO_RECEIPTS_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ ids: chunk.map(r => r.metadata.ticket_id) }),
        });
        const json = await resp.json();
        receipts = json?.data ?? {};
      } catch (e) {
        console.warn('⚠️ [Expo] getReceipts error:', e);
        continue;
      }
      // Sem recibo ainda = não ficou pronto; tenta de novo na próxima hora.
      const updates = chunk.filter(r => receipts[r.metadata.ticket_id]);
      for (let j = 0; j < updates.length; j += 50) {
        await Promise.all(updates.slice(j, j + 50).map(async r => {
          const rc = receipts[r.metadata.ticket_id];
          const ok = rc.status === 'ok';
          const code = ok ? null : (rc.details?.error ?? rc.message ?? 'unknown');
          // Cópia entregue em outro aparelho da conta: o aluno recebeu, o envio segue 'sent' (conta no limite).
          const keepSent = !ok && r.metadata.copy_ok === true;
          const { error: upErr } = await supabase
            .from('notification_logs')
            .update({
              ...(ok || keepSent ? {} : { status: 'failed', error_message: code }),
              metadata: { ...r.metadata, delivery: ok ? 'delivered' : 'error', ...(code ? { delivery_error: code } : {}) },
            })
            .eq('id', r.id);
          if (upErr) {
            console.warn('⚠️ [Expo] receipt update error:', upErr.message);
            return;
          }
          out.checked += 1;
          if (ok) out.delivered += 1; else out.failed += 1;
          if (code === 'DeviceNotRegistered' && r.metadata.push_token) {
            deadTokens.push({ userId: r.user_id, token: r.metadata.push_token });
          }
          if (code === 'DeveloperError' && r.metadata.push_token) {
            devErrTokens.set(r.metadata.push_token, r.user_id);
          }
        }));
      }
    }

    // Só apaga se o aluno ainda estiver com o mesmo token (pode ter reinstalado).
    for (const d of deadTokens) {
      const { error: clrErr } = await supabase
        .from('charlotte_users')
        .update({ expo_push_token: null })
        .eq('id', d.userId)
        .eq('expo_push_token', d.token);
      if (clrErr) console.warn('⚠️ [Expo] receipt token cleanup error:', clrErr.message);
    }
    await dropDeveloperErrorTokens(supabase, devErrTokens, out.checked);
    console.log(`[Expo] Recibos: ${out.checked} conferidos, ${out.delivered} entregues, ${out.failed} com erro`);
  } catch (e) {
    console.error('❌ [Expo] receipts error:', e);
  }
  return out;
}

// ── helpers ──────────────────────────────────────────────────────────────────

/**
 * Idioma do push: o do aparelho do aluno (app_language, gravado pelo app com o
 * token). Sem ele (apps antigos), vale a regra anterior: Novice em português.
 */
export function pushIsPt(u: { app_language?: string | null; charlotte_level?: string | null }): boolean {
  if (u.app_language === 'pt') return true;
  if (u.app_language === 'en') return false;
  return u.charlotte_level === 'Novice';
}

interface NotifUser {
  id: string;
  name: string | null;
  expo_push_token: string;
  charlotte_level: string | null;
  app_language: string | null;
  timezone: string | null;
}

/** Fetch charlotte_users rows for a list of user_ids (token + name + level + tz). */
async function fetchCharlotteUsers(supabase: any, userIds: string[]): Promise<NotifUser[]> {
  if (!userIds.length) return [];
  const data = await readIn<any>('alunos', userIds, chunk => supabase
    .from('charlotte_users')
    .select('id, name, expo_push_token, charlotte_level, app_language, timezone')
    .in('id', chunk)
    .not('expo_push_token', 'is', null)
    .order('id'));
  return data.filter((u: any) => u.expo_push_token?.startsWith('ExponentPushToken[')) as NotifUser[];
}

// ── Per-type target LOCAL hour (in each user's own timezone) ────────────────
// The scheduler runs hourly; each sender drops users whose local hour does
// not match these constants. Monday 9 is weekday 1.
const TARGET_HOUR_DAILY    = 11;
const TARGET_HOUR_GOAL     = 16;
const TARGET_HOUR_STREAK   = 18;
const TARGET_HOUR_PRAISE   = 18;
const TARGET_HOUR_WEEKLY   = 9;
const TARGET_HOUR_BUDDY    = 19;
const WEEKLY_DAY_OF_WEEK   = 1; // Monday

// ── 1. Streak reminders ──────────────────────────────────────────────────────
export async function sendStreakReminders(supabase: any): Promise<void> {
  console.log('🔥 [Expo] Checking streak reminders...');
  try {
    const now = new Date();
    const todayUTC     = now.toISOString().split('T')[0];
    const yesterdayUTC = new Date(now.getTime() - 86400000).toISOString().split('T')[0];

    // Streak "em risco" = praticou ontem (last_practice_date = yesterday) mas ainda não hoje.
    // Se last_practice_date < ontem, o streak já quebrou — não enviar reminder.
    // Usamos UTC como aproximação server-side; a filtragem por hora local (usersAtLocalHour) garante
    // que a notificação chega no horário certo para cada fuso.
    // Proteção da semana (streak_freezes): quem faltou só ontem e ainda tem proteção também está em risco
    // hoje — se praticar, a sequência continua; se não, zera amanhã.
    const dayBeforeUTC = new Date(now.getTime() - 2 * 86400000).toISOString().split('T')[0];
    const atRiskRaw = await readAll<any>('sequência em risco', () => supabase
      .from('charlotte_progress')
      .select('user_id, streak_days, last_practice_date')
      .gt('streak_days', 0)
      .in('last_practice_date', [yesterdayUTC, dayBeforeUTC])
      .order('user_id'));
    const missedYesterday = atRiskRaw.filter((r: any) => r.last_practice_date === dayBeforeUTC).map((r: any) => r.user_id);
    const usedFreeze = new Set<string>();
    if (missedYesterday.length) {
      const weekAgo = new Date(now.getTime() - 7 * 86400000).toISOString().split('T')[0];
      const fr = await readIn<any>('proteção da sequência', missedYesterday, chunk => supabase.from('streak_freezes')
        .select('user_id, day').in('user_id', chunk).gte('day', weekAgo).order('user_id').order('day'));
      for (const r of fr) usedFreeze.add(String(r.user_id));
    }
    const atRisk = atRiskRaw.filter((r: any) => r.last_practice_date === yesterdayUTC || !usedFreeze.has(String(r.user_id)));

    if (!atRisk?.length) { console.log('✅ [Expo] No streak risks today'); return; }

    const allUserIds = atRisk.map((r: any) => r.user_id);
    const allowedIds = await filterFrequencyCap(supabase, allUserIds, 'streak_reminder');
    const skipped = allUserIds.length - allowedIds.length;
    if (skipped > 0) console.log(`⏭️ [Expo] streak: skipping ${skipped} user(s) at daily cap`);
    if (!allowedIds.length) return;

    const allUsers = await fetchCharlotteUsers(supabase, allowedIds);
    const cuUsers = usersAtLocalHour(allUsers, TARGET_HOUR_STREAK);
    if (!cuUsers.length) { console.log(`⏱️ [Expo] streak: no users at local ${TARGET_HOUR_STREAK}h this run`); return; }
    const streakMap = Object.fromEntries(atRisk.map((r: any) => [r.user_id, r.streak_days]));

    // Novelty decay — exclude the last N variants each user has already seen.
    const recentHashes = await fetchRecentVariantHashes(
      supabase,
      cuUsers.map((u: any) => u.id),
      'streak_reminder',
    );

    const hashByUser: Record<string, string> = {};
    const messages: ExpoMessage[] = [];
    const senders: any[] = [];
    for (const u of cuUsers) {
      const isNovice = pushIsPt(u); // true = português
      const firstName = u.name?.split(/[\s\-]+/)[0] ?? 'there';
      const days = streakMap[u.id] ?? 1;
      const picked = pickCoreTemplate(
        'streak_reminder',
        isNovice,
        { name: firstName, streak: days, streakDays: streakDaysLabel(days, isNovice) },
        recentHashes.get(u.id) ?? new Set(),
      );
      if (!picked) continue;
      hashByUser[u.id] = picked.hash;
      messages.push({
        to: u.expo_push_token,
        title: picked.msg.title,
        body: picked.msg.body,
        data: { screen: 'chat', type: 'streak_reminder' },
        sound: 'default',
        priority: 'high',
      });
      senders.push(u);
    }

    const { sent, errors } = await sendExpoPush(messages, supabase);
    console.log(`✅ [Expo] Streak reminders: ${sent} sent, ${errors} errors`);
    await logRnPushes(supabase, senders.map((u: any, i: number) => ({
      userId: u.id,
      type: 'streak_reminder',
      variantHash: hashByUser[u.id],
      title: messages[i]?.title,
      body:  messages[i]?.body,
    })));
  } catch (e) {
    console.error('❌ [Expo] Streak reminder error:', e);
  }
}

// ── 2. Daily reminder ────────────────────────────────────────────────────────
export async function sendDailyReminders(supabase: any, shard: PushShard = ALL): Promise<void> {
  console.log('⏰ [Expo] Sending daily reminders...');
  try {
    // Alunos com push na hora do lembrete no fuso deles (a escolhida no Perfil, 9h a 20h, ou 11h no
    // automático) e ainda sem prática no dia local. O banco filtra (public.push_users_at_hour).
    const tzFiltered = await readAll<any>('alunos do lembrete', () => supabase
      .rpc('push_users_at_hour', { p_mode: 'daily', ...shardArgs(shard), p_now: new Date().toISOString() })
      .order('id'));
    if (!tzFiltered.length) { console.log('⏱️ [Expo] daily: no users at their reminder hour this run'); return; }

    const allowedIds = await filterFrequencyCap(
      supabase,
      tzFiltered.map((u: any) => u.id),
      'daily_reminder',
    );
    const skipped = tzFiltered.length - allowedIds.length;
    if (skipped > 0) console.log(`⏭️ [Expo] daily: skipping ${skipped} user(s) at daily cap`);
    const allowed = new Set(allowedIds);
    const eligible = tzFiltered.filter((u: any) => allowed.has(u.id));
    if (!eligible.length) return;

    const streakMap = Object.fromEntries(eligible.map((u: any) => [u.id, u.streak_days ?? 0]));

    const hasAnyStreak = eligible.some((u: any) => (streakMap[u.id] ?? 0) > 0);

    // Generate 2 pools (Novice PT + Advanced EN) — 2 GPT calls total regardless of user count
    const [poolNovice, poolAdvanced, recentHashes] = await Promise.all([
      generateTemplatePool('reminder', true,  hasAnyStreak),
      generateTemplatePool('reminder', false, hasAnyStreak),
      fetchRecentVariantHashes(supabase, allowedIds, 'daily_reminder'),
    ]);

    const fallbackNovice   = { title: '📚 Hora de praticar!', body: '{name}, a Charlotte está esperando por você hoje!' };
    const fallbackAdvanced = { title: '📚 Time to practice!', body: '{name}, Charlotte is ready for you today!' };

    console.log(`⏰ [Expo] Sending reminders to ${eligible.length} users...`);

    const perUserHash: Record<string, string> = {};
    const messages: ExpoMessage[] = eligible.map((u: any) => {
      const firstName = u.name?.split(/[\s\-]+/)[0] ?? 'there';
      const isNovice  = pushIsPt(u); // true = português
      const streak    = streakMap[u.id] ?? 0;
      const { msg, hash } = pickTemplate(
        isNovice ? poolNovice : poolAdvanced,
        isNovice ? fallbackNovice : fallbackAdvanced,
        firstName,
        undefined,
        streak > 0 ? streak : undefined,
        recentHashes.get(u.id) ?? new Set(),
      );
      perUserHash[u.id] = hash;
      return { to: u.expo_push_token, ...msg, data: { screen: 'chat', type: 'daily_reminder' }, sound: 'default', priority: 'high' };
    });

    const { sent, errors } = await sendExpoPush(messages, supabase);
    console.log(`✅ [Expo] Daily reminders: ${sent} sent, ${errors} errors`);
    await logRnPushes(supabase, eligible.map((u: any, i: number) => ({
      userId: u.id,
      type: 'daily_reminder',
      variantHash: perUserHash[u.id],
      title: messages[i]?.title,
      body:  messages[i]?.body,
    })));
  } catch (e) {
    console.error('❌ [Expo] Daily reminder error:', e);
  }
}

// ── 3. Charlotte message (motivational) ─────────────────────────────────────
export async function sendCharlotteMessages(supabase: any, shard: PushShard = ALL): Promise<void> {
  console.log('💬 [Expo] Sending Charlotte praise messages...');
  try {
    // Quem já praticou no dia local e está às 18h no fuso dele. O banco filtra (public.push_users_at_hour).
    const tzFiltered = await readAll<any>('alunos do elogio', () => supabase
      .rpc('push_users_at_hour', { p_mode: 'praise', ...shardArgs(shard), p_now: new Date().toISOString() })
      .order('id'));
    if (!tzFiltered.length) { console.log(`⏱️ [Expo] praise: no users at local ${TARGET_HOUR_PRAISE}h this run`); return; }

    const allowedIds = await filterFrequencyCap(
      supabase,
      tzFiltered.map((u: any) => u.id),
      'charlotte_message',
    );
    const skipped = tzFiltered.length - allowedIds.length;
    if (skipped > 0) console.log(`⏭️ [Expo] praise: skipping ${skipped} user(s) at daily cap`);
    const allowed = new Set(allowedIds);
    const cuUsers = tzFiltered.filter((u: any) => allowed.has(u.id));
    if (!cuUsers.length) return;

    const xpMap     = Object.fromEntries(cuUsers.map((r: any) => [r.id, r.total_xp ?? 0]));
    const streakMap = Object.fromEntries(cuUsers.map((r: any) => [r.id, r.streak_days ?? 0]));

    // Fetch last 48h of practices — covers all user timezones regardless of UTC offset.
    // XP is then counted per user based on their own local date (same pattern used everywhere).
    const since48h = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
    const todayRows = await readIn<any>('práticas de hoje', allowedIds, chunk => supabase
      .from('charlotte_practices')
      .select('id, user_id, xp_earned, created_at')
      .gte('created_at', since48h)
      .in('user_id', chunk)
      .order('id'));
    const userTzMap = Object.fromEntries(cuUsers.map((u: any) => [String(u.id), u.timezone as string]));
    const todayXpMap: Record<string, number> = {};
    for (const r of (todayRows ?? [])) {
      const tz          = userTzMap[r.user_id] ?? DEFAULT_TZ;
      const localToday  = localDateForTz(tz);
      const practiceDay = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(r.created_at));
      if (practiceDay === localToday) {
        todayXpMap[r.user_id] = (todayXpMap[r.user_id] ?? 0) + (r.xp_earned ?? 0);
      }
    }

    // Generate 2 pools (Novice PT + Advanced EN) — 2 GPT calls total
    const [poolNovice, poolAdvanced, recentHashes] = await Promise.all([
      generateTemplatePool('praise', true,  false),
      generateTemplatePool('praise', false, false),
      fetchRecentVariantHashes(supabase, allowedIds, 'charlotte_message'),
    ]);

    const fallbackNovice   = { title: 'Ótimo trabalho hoje!', body: '{name}, você praticou hoje e ganhou {xp} XP! Continue assim.' };
    const fallbackAdvanced = { title: 'Great work today!',    body: '{name}, you practiced today and earned {xp} XP! Keep it up.' };

    console.log(`💬 [Expo] Sending praise to ${cuUsers.length} users...`);

    const perUserHash: Record<string, string> = {};
    const messages: ExpoMessage[] = cuUsers.map((u: any) => {
      const firstName = u.name?.split(/[\s\-]+/)[0] ?? 'there';
      const isNovice  = pushIsPt(u); // true = português
      const xp        = todayXpMap[u.id] ?? 0;
      const streak    = streakMap[u.id] ?? 0;
      const { msg, hash } = pickTemplate(
        isNovice ? poolNovice : poolAdvanced,
        isNovice ? fallbackNovice : fallbackAdvanced,
        firstName,
        xp > 0 ? xp : undefined,
        streak > 0 ? streak : undefined,
        recentHashes.get(u.id) ?? new Set(),
      );
      perUserHash[u.id] = hash;
      return { to: u.expo_push_token, ...msg, data: { screen: 'chat', type: 'charlotte_message' }, sound: 'default', priority: 'high' };
    });

    const { sent, errors } = await sendExpoPush(messages, supabase);
    console.log(`✅ [Expo] Charlotte praise: ${sent} sent, ${errors} errors`);
    await logRnPushes(supabase, cuUsers.map((u: any, i: number) => ({
      userId: u.id,
      type: 'charlotte_message',
      variantHash: perUserHash[u.id],
      title: messages[i]?.title,
      body:  messages[i]?.body,
    })));
  } catch (e) {
    console.error('❌ [Expo] Charlotte message error:', e);
  }
}

// ── 4. XP milestone (called from server after XP is awarded) ────────────────
export async function sendXPMilestoneNotification(
  supabase: any,
  userId: string,
  milestone: number
): Promise<void> {
  try {
    const { data: user } = await supabase
      .from('charlotte_users')
      .select('expo_push_token, name, charlotte_level, app_language')
      .eq('id', userId)
      .single();

    if (!user?.expo_push_token?.startsWith('ExponentPushToken[')) return;

    const allowed = await filterFrequencyCap(supabase, [userId], 'xp_milestone');
    if (!allowed.length) {
      console.log(`⏭️ [Expo] xp_milestone ${milestone} skipped — user at daily cap`);
      return;
    }

    const firstName = user.name?.split(' ')[0] ?? 'Você';
    const isNovice  = pushIsPt(user as any); // true = português
    const recent = await fetchRecentVariantHashes(supabase, [userId], 'xp_milestone');
    const picked = pickCoreTemplate(
      'xp_milestone',
      isNovice,
      { name: firstName, milestone: milestone.toLocaleString(isNovice ? 'pt-BR' : 'en-US') },
      recent.get(userId) ?? new Set(),
    );
    if (!picked) return;

    await sendExpoPush([{
      to: user.expo_push_token,
      title: picked.msg.title,
      body:  picked.msg.body,
      data:  { screen: 'chat', type: 'xp_milestone', milestone },
      sound: 'default',
      priority: 'high',
    }], supabase);

    console.log(`✅ [Expo] XP milestone ${milestone} sent to ${userId}`);
    await logRnPushes(supabase, [{
      userId, type: 'xp_milestone',
      variantHash: picked.hash,
      title: picked.msg.title, body: picked.msg.body,
    }]);
  } catch (e) {
    console.error('❌ [Expo] XP milestone error:', e);
  }
}

// ── Avisos da assinatura do site (transacional: sem limite diário de push) ────
// Fim do teste grátis, cobrança recusada etc. Abre o Perfil, onde fica "Gerenciar assinatura".
export async function sendSubscriptionPush(
  supabase: any, userId: string, msg: { pt: { title: string; body: string }; en: { title: string; body: string } }, kind: string,
): Promise<boolean> {
  const type = 'web_sub_notice' as const;
  try {
    const { data: user } = await supabase.from('charlotte_users')
      .select('expo_push_token, charlotte_level, app_language').eq('id', userId).single();
    if (!user?.expo_push_token?.startsWith('ExponentPushToken[')) return false;
    const m = pushIsPt(user as any) ? msg.pt : msg.en;
    const { sent } = await sendExpoPush([{
      to: user.expo_push_token, title: m.title, body: m.body,
      data: { screen: 'profile', type, kind }, sound: 'default', priority: 'high',
    }], supabase);
    await logRnPushes(supabase, [{ userId, type, variantHash: type, title: m.title, body: m.body }]);
    return sent > 0;
  } catch (e) {
    console.error('[Expo] subscription push error:', e);
    return false;
  }
}

// ── 5. Goal reminders ────────────────────────────────────────────────────────
// Desafio da semana quase lá: de quinta a domingo, à tarde (hora local), quem passou de 60% do
// desafio e ainda não concluiu recebe quanto falta, qual é e quanto vale (lib/missions). Abre Metas.
// Antes falava de uma "meta semanal de 100 XP" que não existia no app.
export async function sendGoalReminders(supabase: any, shard: PushShard = ALL): Promise<void> {
  console.log('[Expo] Checking weekly challenge reminders...');
  try {
    const since = new Date(Date.now() - 4 * 86400000).toISOString();
    const rows = await readAll<any>('ativos do desafio', () => supabase
      .rpc('push_active_users', { p_since: since, ...shardArgs(shard) }).order('user_id'));
    const activeIds = rows.map(r => String(r.user_id));
    if (!activeIds.length) return;

    const allUsers = await fetchCharlotteUsers(supabase, activeIds);
    const now = new Date();
    // Quinta (4) a domingo (0), no dia local do aluno.
    const tzFiltered = usersAtLocalHour(allUsers, TARGET_HOUR_GOAL)
      .filter((u: any) => [4, 5, 6, 0].includes(localDayInTz(now, u.timezone || DEFAULT_TZ)));
    if (!tzFiltered.length) return;

    const allowedIds = new Set(await filterFrequencyCap(supabase, tzFiltered.map((u: any) => u.id), 'goal_reminder'));
    const messages: ExpoMessage[] = [];
    const senders: any[] = [];
    for (const u of tzFiltered.filter((x: any) => allowedIds.has(x.id))) {
      const g = await goalsFor(supabase, u.id, { credit: false });
      const w = g.weekly;
      if (w.completed || w.current / w.target < 0.6) continue;
      const pt = pushIsPt(u);
      const left = w.target - w.current;
      const name = u.name?.split(/[\s\-]+/)[0] ?? '';
      const unit = pt ? w.unit.pt : w.unit.en;
      messages.push({
        to: u.expo_push_token,
        title: pt ? '🎯 Desafio da semana: falta pouco' : '🎯 Weekly challenge: almost there',
        body: pt
          ? `${name ? `${name}, f` : 'F'}altam ${left} ${unit} para concluir: ${w.title.pt}. Vale ${w.xp} XP.`
          : `${name ? `${name}, ` : ''}${left} ${unit} to go: ${w.title.en}. Worth ${w.xp} XP.`,
        data: { screen: 'goals', type: 'goal_reminder', challenge: w.id },
        sound: 'default',
        priority: 'high',
      });
      senders.push(u);
    }
    if (!messages.length) return;
    const { sent, errors } = await sendExpoPush(messages, supabase);
    console.log(`[Expo] Weekly challenge reminders: ${sent} sent, ${errors} errors`);
    await logRnPushes(supabase, senders.map((u: any, i: number) => ({
      userId: u.id, type: 'goal_reminder', title: messages[i]?.title, body: messages[i]?.body,
    })));
  } catch (e) {
    console.error('[Expo] Goal reminder error:', e);
  }
}

// ── 6. Weekly challenge ──────────────────────────────────────────────────────
// Segunda de manhã, para quem praticou na semana anterior. Anuncia exatamente o desafio da semana
// que o aluno vê no app (lib/missions: mesmo modelo, meta pelo nível, onde fazer e XP) e abre a
// tela de Metas. Antes eram frases soltas que o app não media nem pagava.
export async function sendWeeklyChallenges(supabase: any, shard: PushShard = ALL): Promise<void> {
  console.log('💪 [Expo] Sending weekly challenges...');
  try {
    const now = new Date();
    const lastWeek = new Date(now.getTime() - 7 * 86400000);

    // Users active in last 7 days
    const activeRows = await readAll<any>('ativos da semana', () => supabase
      .rpc('push_active_users', { p_since: lastWeek.toISOString(), ...shardArgs(shard) }).order('user_id'));
    const activeIds = activeRows.map((r: any) => String(r.user_id));
    if (!activeIds.length) { console.log('✅ [Expo] No active users last week'); return; }

    const allUsers = await fetchCharlotteUsers(supabase, activeIds);
    const tzFiltered = usersAtLocalHour(allUsers, TARGET_HOUR_WEEKLY, WEEKLY_DAY_OF_WEEK);
    if (!tzFiltered.length) {
      console.log(`⏱️ [Expo] weekly: no users at Mon ${TARGET_HOUR_WEEKLY}h local this run`);
      return;
    }

    const allowedIds = await filterFrequencyCap(supabase, tzFiltered.map((u: any) => u.id), 'weekly_challenge');
    const skipped = tzFiltered.length - allowedIds.length;
    if (skipped > 0) console.log(`⏭️ [Expo] weekly: skipping ${skipped} user(s) at daily cap`);
    if (!allowedIds.length) return;

    const allowed = new Set(allowedIds);
    const cuUsers = tzFiltered.filter((u: any) => allowed.has(u.id));
    if (!cuUsers.length) return;

    const messages: ExpoMessage[] = cuUsers.map((u: any) => {
      const pt = pushIsPt(u);
      const level = (['Novice', 'Inter', 'Advanced'].includes(u.charlotte_level) ? u.charlotte_level : 'Novice') as MissionLevel;
      const p = periodsFor(u.timezone);
      const t = pickWeekly(u.id, p);
      const tx = missionTexts(t, level, u.id, p.weekStart);
      return {
        to: u.expo_push_token,
        title: pt ? '🏆 Desafio da semana' : '🏆 Weekly challenge',
        body: pt ? `${tx.title.pt}. ${tx.where.pt}. Vale ${t.xp} XP.` : `${tx.title.en}. ${tx.where.en}. Worth ${t.xp} XP.`,
        data: { screen: 'goals', type: 'weekly_challenge', challenge: t.id },
        sound: 'default',
        priority: 'high',
      };
    });

    const { sent, errors } = await sendExpoPush(messages, supabase);
    console.log(`✅ [Expo] Weekly challenges: ${sent} sent, ${errors} errors`);
    await logRnPushes(supabase, cuUsers.map((u: any, i: number) => ({
      userId: u.id,
      type: 'weekly_challenge',
      title: messages[i]?.title,
      body:  messages[i]?.body,
    })));
  } catch (e) {
    console.error('❌ [Expo] Weekly challenge error:', e);
  }
}

// ════════════════════════════════════════════════════════════════════════════
// ══ RE-ENGAGEMENT DISPATCHER ════════════════════════════════════════════════
// ════════════════════════════════════════════════════════════════════════════
//
// Single dispatcher that covers every re-engagement signal. For each active
// user the dispatcher computes all applicable signals for the user's CURRENT
// local hour, picks the single highest-priority one, and emits it. Frequency
// cap (1/day/type) plus the mutually-exclusive ENGAGEMENT_TYPES set guarantee
// a user sees at most ONE re-engagement push per day on top of the core
// daily/praise/streak/goal cadence.

const XP_MILESTONES = [100, 250, 500, 1000, 2500, 5000, 10000];

function nextXpMilestone(totalXp: number): { value: number; delta: number } | null {
  for (const m of XP_MILESTONES) {
    if (totalXp < m) return { value: m, delta: m - totalXp };
  }
  return null;
}

function daysBetweenUtc(earlier: Date, later: Date): number {
  return Math.floor((later.getTime() - earlier.getTime()) / 86400000);
}

// Target hour for each re-engagement type (USER local hour).
const ENGAGEMENT_TARGET_HOUR: Record<string, number> = {
  trial_ending_72h:      10,
  trial_ending_24h:      10,
  sub_expired_1d:        11,
  streak_saver:          20,
  streak_milestone_ahead: 20,
  streak_broken:         12,
  level_imminent:        17,
  cadence_drop:          12,
  weekly_recap:          19, // Sunday only
  charlotte_checkin:     15, // Tuesday and Thursday
  reengagement_3d:       12,
  reengagement_7d:       12,
  reengagement_14d:      12,
  reengagement_30d:      12,
  // micro_checkin: dynamic, uses user's usual practice hour + 2h
};

// Priority (highest first). When multiple signals fire in the same hour,
// dispatcher emits the first match.
const ENGAGEMENT_PRIORITY: NotificationType['id'][] = [
  'sub_expired_1d',
  'trial_ending_24h',
  'trial_ending_72h',
  'streak_saver',
  'streak_milestone_ahead',
  'streak_broken',
  'reengagement_30d',
  'reengagement_14d',
  'level_imminent',
  'cadence_drop',
  'micro_checkin',
  'reengagement_7d',
  'weekly_recap',
  'charlotte_checkin',
  'reengagement_3d',
];

interface EngagementUser {
  id: string;
  name: string | null;
  expo_push_token: string;
  charlotte_level: string | null;
  app_language: string | null;
  timezone: string | null;
  last_practice_at: string | null;
  trial_ends_at: string | null;
  subscription_status: string | null;
  subscription_expires_at: string | null;
  is_institutional: boolean | null;
  reminder_hour: number | null; // horário escolhido no Perfil (null = automático)
  total_xp: number;
  streak_days: number;
  practiced_today: boolean;
  practices_this_week: number;
  practices_prev_4weeks_avg: number;
  usual_hour: number | null; // hora local mais comum de prática em 4 semanas (null = menos de 5 práticas)
  previous_streak_days: number; // streak as of yesterday's cron
}

// Render a template with standard placeholders.
function renderTemplate(
  tpl: { title: string; body: string },
  vars: Record<string, string | number | undefined>,
): { title: string; body: string } {
  const replace = (s: string) => s.replace(/\{(\w+)\}/g, (_, k) =>
    vars[k] != null ? String(vars[k]) : '',
  );
  return { title: replace(tpl.title), body: replace(tpl.body) };
}

// Hardcoded template pools per type. Each has PT (Novice) and EN
// (Inter/Advanced) variants; dispatcher picks a random one per send.
// Placeholders: {name}, {streak}, {xp}, {milestone}, {missingXp}, {days}.
interface ReengTemplates {
  pt: { title: string; body: string }[];
  en: { title: string; body: string }[];
}

const ENGAGEMENT_TEMPLATES: Record<string, ReengTemplates> = {
  streak_saver: {
    pt: [
      { title: '🔥 Segura essa sequência!', body: '{name}, você está a poucas horas de quebrar seus {streak} dias. Bora salvar?' },
      { title: '⏰ Sua sequência tá em risco', body: 'Ainda dá tempo, {name}! {streak} dias esperam você voltar hoje.' },
      { title: '🔥 Não deixa a sequência morrer', body: '{streak} dias em jogo, {name}. 2 minutinhos salvam.' },
      { title: '💪 {streak} dias merecem mais 1', body: '{name}, você construiu algo. Não deixa a meia-noite levar.' },
      { title: '⚡ Chama a atenção da Charlotte', body: '{name}, uma sessão curta agora mantém sua chama acesa.' },
    ],
    en: [
      { title: '🔥 Save your streak!', body: '{name}, a few hours left before your {streak}-day streak ends. Save it now?' },
      { title: '⏰ Your streak is at risk', body: 'Still time, {name}! Your {streak}-day streak is waiting.' },
      { title: '🔥 Don\'t break the chain', body: '{streak} days on the line, {name}. 2 minutes to save it.' },
      { title: '💪 {streak} days deserve one more', body: '{name}, you built something. Don\'t let midnight take it.' },
      { title: '⚡ Keep the fire alive', body: '{name}, one quick session keeps your momentum going.' },
    ],
  },
  streak_milestone_ahead: {
    pt: [
      { title: '🎯 Amanhã é marco!', body: '{name}, praticar hoje te leva pra {days} dias consecutivos amanhã. Bora fechar?' },
      { title: '✨ Próxima parada: {days} dias', body: '{name}, cada dia de prática conta pra chegar lá.' },
      { title: '🚀 Tá pertinho de {days} dias', body: '{name}, mais um dia e você desbloqueia um marco.' },
      { title: '🎉 Amanhã você celebra', body: '{name}, só falta hoje pra cravar {days} dias.' },
    ],
    en: [
      { title: '🎯 Milestone tomorrow!', body: '{name}, practice today to hit {days} days in a row tomorrow.' },
      { title: '✨ Next stop: {days} days', body: '{name}, every session counts toward that milestone.' },
      { title: '🚀 Almost at {days} days', body: '{name}, one more day and you unlock a milestone.' },
      { title: '🎉 Tomorrow you celebrate', body: '{name}, today\'s the last step to lock in {days} days.' },
    ],
  },
  streak_broken: {
    pt: [
      { title: '💫 Uma sequência quebra, outra começa', body: '{name}, vamos do zero juntos? A primeira é a mais importante.' },
      { title: '🌱 Recomeça hoje', body: 'A Charlotte ainda está aqui, {name}. Que tal retomar?' },
      { title: '☀️ Novo dia, nova sequência', body: '{name}, o ontem passou. Hoje começa de novo.' },
      { title: '💙 Sem julgamento', body: 'A Charlotte não vai a lugar nenhum, {name}. Bora começar de novo?' },
    ],
    en: [
      { title: '💫 One streak ends, another begins', body: '{name}, let\'s start fresh? Day one is the most important.' },
      { title: '🌱 Start again today', body: 'Charlotte is still here, {name}. How about picking it back up?' },
      { title: '☀️ New day, new streak', body: '{name}, yesterday\'s gone. Today starts over.' },
      { title: '💙 No judgement here', body: 'Charlotte isn\'t going anywhere, {name}. Ready to start again?' },
    ],
  },
  level_imminent: {
    pt: [
      { title: '🎯 Falta pouco pra {milestone} XP', body: 'Só {missingXp} XP, {name}. Uma sessão curta te leva lá.' },
      { title: '✨ {missingXp} XP pro próximo marco', body: '{name}, você está na reta final pra {milestone} XP!' },
      { title: '🚀 Tá na reta final', body: '{name}, {missingXp} XP e pronto — {milestone} é seu.' },
      { title: '⚡ Cruzou a linha?', body: 'Não ainda, {name}. Faltam {missingXp} XP pra {milestone}.' },
      { title: '🏆 Uma sessão resolve', body: '{name}, {missingXp} XP separam você de {milestone}. Bora?' },
    ],
    en: [
      { title: '🎯 Just {missingXp} XP to {milestone}', body: 'You\'re nearly there, {name}. One short session does it.' },
      { title: '✨ {missingXp} XP from your next milestone', body: '{name}, so close to {milestone} XP — go get it!' },
      { title: '🚀 On the final stretch', body: '{name}, {missingXp} XP and {milestone} is yours.' },
      { title: '⚡ Line crossed yet?', body: 'Not quite, {name}. {missingXp} XP to go for {milestone}.' },
      { title: '🏆 One session away', body: '{name}, {missingXp} XP between you and {milestone}. Let\'s go?' },
    ],
  },
  micro_checkin: {
    pt: [
      { title: '👋 Oi, {name}', body: 'Tô por aqui se você tiver uns 2 minutinhos hoje.' },
      { title: '💬 Charlotte pergunta...', body: '{name}, como foi o dia? Vamos praticar um pouquinho?' },
      { title: '🌿 Pausa rápida?', body: '{name}, que tal respirar e treinar um pouco de inglês?' },
      { title: '☕ Brecha na agenda?', body: '{name}, tenho 5 frases separadas pra você.' },
      { title: '💭 Lembrei de você', body: 'Uma sessão curta, {name}. Promessa rápida.' },
    ],
    en: [
      { title: '👋 Hey, {name}', body: 'I\'m here if you have a couple of minutes today.' },
      { title: '💬 Charlotte here', body: '{name}, how\'s your day going? A quick session?' },
      { title: '🌿 Quick break?', body: '{name}, how about a breather and some English?' },
      { title: '☕ Got a moment?', body: '{name}, I\'ve got 5 sentences ready for you.' },
      { title: '💭 Thought of you', body: 'A quick session, {name}. Fast promise.' },
    ],
  },
  cadence_drop: {
    pt: [
      { title: '🌿 Semana corrida?', body: '{name}, só uma sessão curta hoje pra retomar o flow.' },
      { title: '💡 Que tal uma pausa produtiva?', body: 'Poucos minutos, {name}, e sua semana já volta aos trilhos.' },
      { title: '🕰 Sentindo a falta do ritmo?', body: '{name}, pequeno passo hoje, grande progresso amanhã.' },
      { title: '🔁 Retoma o flow', body: '{name}, uma sessão curta traz tudo de volta.' },
    ],
    en: [
      { title: '🌿 Busy week?', body: '{name}, just one quick session today to get back in the flow.' },
      { title: '💡 Take a productive break', body: 'A few minutes, {name}, and your week is back on track.' },
      { title: '🕰 Missing the rhythm?', body: '{name}, small step today, big progress tomorrow.' },
      { title: '🔁 Get back in the flow', body: '{name}, one short session brings it all back.' },
    ],
  },
  weekly_recap: {
    pt: [
      { title: '📊 Sua semana com a Charlotte', body: '{xp} XP, ótimo trabalho {name}! Bora repetir na próxima?' },
      { title: '✨ Semana fechada', body: '{name}, você somou {xp} XP. Que tal planejar a próxima?' },
      { title: '📈 Domingo de balanço', body: '{name}, {xp} XP esta semana. Segunda é novo capítulo.' },
      { title: '🌟 Você chegou longe', body: 'Semana com {xp} XP, {name}. Vamos repetir?' },
    ],
    en: [
      { title: '📊 Your week with Charlotte', body: '{xp} XP, great work {name}! Ready for the next one?' },
      { title: '✨ Week wrapped', body: '{name}, you earned {xp} XP. Let\'s plan the next one?' },
      { title: '📈 Sunday recap', body: '{name}, {xp} XP this week. Monday is a new chapter.' },
      { title: '🌟 You came a long way', body: '{xp} XP this week, {name}. Let\'s do it again?' },
    ],
  },
  charlotte_checkin: {
    pt: [
      { title: '💭 Pensei em você hoje', body: '{name}, 2 minutinhos de inglês?' },
      { title: '☕ Oi, {name}', body: 'Só passando pra ver como está. Vamos praticar?' },
      { title: '✨ Saudade de você', body: 'Vamos conversar, {name}? Só uma sessão curta.' },
      { title: '💬 Aqui do outro lado', body: '{name}, tudo bem? Bora treinar um pouquinho?' },
      { title: '⏰ Uma horinha livre?', body: '{name}, qualquer horinha é horinha de inglês.' },
    ],
    en: [
      { title: '💭 Thinking of you today', body: '{name}, got 2 minutes for some English?' },
      { title: '☕ Hey, {name}', body: 'Just checking in. Want to practice?' },
      { title: '✨ Miss you', body: 'Let\'s chat, {name}? Just a quick session.' },
      { title: '💬 From this side', body: '{name}, all good? Let\'s train a bit?' },
      { title: '⏰ Any time is English time', body: '{name}, even small moments count.' },
    ],
  },
  trial_ending_72h: {
    pt: [
      { title: '⏳ 3 dias restantes no teste', body: '{name}, continue sem interrupção. Seu progresso merece!' },
      { title: '✨ Seu teste grátis acaba em 3 dias', body: '{name}, mantenha o ritmo com a Charlotte.' },
      { title: '🎯 3 dias pra decidir', body: '{name}, sua jornada continua com um clique.' },
      { title: '💙 72h pra escolher seguir', body: '{name}, olha tudo que já construiu.' },
    ],
    en: [
      { title: '⏳ 3 days left in your trial', body: '{name}, keep going without interruption.' },
      { title: '✨ Your free trial ends in 3 days', body: '{name}, keep the momentum with Charlotte.' },
      { title: '🎯 3 days to decide', body: '{name}, your journey continues with one tap.' },
      { title: '💙 72h to choose to keep going', body: '{name}, look at everything you\'ve built.' },
    ],
  },
  trial_ending_24h: {
    pt: [
      { title: '⏰ Último dia do teste', body: '{name}, amanhã termina — continue por R$ 29,99/mês.' },
      { title: '🚨 24h restantes', body: '{name}, você já evoluiu tanto. Não pare agora.' },
      { title: '💙 Última chance hoje', body: '{name}, amanhã tudo muda. Continue conosco?' },
      { title: '⏳ 24h e conta', body: '{name}, sua jornada vale continuar.' },
    ],
    en: [
      { title: '⏰ Final day of your trial', body: '{name}, it ends tomorrow — continue for $5.99/month.' },
      { title: '🚨 24h left', body: '{name}, you\'ve made so much progress. Don\'t stop now.' },
      { title: '💙 Last chance today', body: '{name}, everything changes tomorrow. Stay with us?' },
      { title: '⏳ 24h and counting', body: '{name}, your journey is worth continuing.' },
    ],
  },
  sub_expired_1d: {
    pt: [
      { title: '💙 Sentimos sua falta', body: '{name}, a Charlotte está esperando. Volta?' },
      { title: '👋 Bem-vindo de volta', body: 'Reative sua assinatura, {name}, e continue de onde parou.' },
      { title: '🔔 Sua conta ficou quieta', body: '{name}, reative e recupere sua jornada.' },
      { title: '🎁 Oferta de boas-vindas', body: '{name}, volta hoje e veja um presente esperando.' },
    ],
    en: [
      { title: '💙 We miss you', body: '{name}, Charlotte is waiting. Come back?' },
      { title: '👋 Welcome back', body: 'Reactivate your subscription, {name}, and pick up where you left off.' },
      { title: '🔔 Your account went quiet', body: '{name}, reactivate and pick up where you left off.' },
      { title: '🎁 Welcome-back offer', body: '{name}, come back today and see what\'s waiting.' },
    ],
  },
  reengagement_3d: {
    pt: [
      { title: '👋 Charlotte sentiu sua falta', body: '{name}, 3 dias sem praticar. Que tal voltar hoje?' },
      { title: '💬 Tudo bem aí?', body: '{name}, a Charlotte está pensando em você.' },
      { title: '🌿 3 dias em pausa', body: '{name}, só uma sessão curta e o ritmo volta.' },
      { title: '☕ Bateu saudade?', body: '{name}, a Charlotte tá aqui quando quiser.' },
    ],
    en: [
      { title: '👋 Charlotte misses you', body: '{name}, 3 days without practice. Come back today?' },
      { title: '💬 Everything okay?', body: '{name}, Charlotte\'s been thinking about you.' },
      { title: '🌿 3 days on pause', body: '{name}, just one short session gets the rhythm back.' },
      { title: '☕ Missing it yet?', body: '{name}, Charlotte\'s here whenever you\'re ready.' },
    ],
  },
  reengagement_7d: {
    pt: [
      { title: '🌱 Seu progresso espera', body: '{name}, você tem {xp} XP guardados. Bora retomar?' },
      { title: '✨ Uma semana sem ver você', body: '{name}, a Charlotte quer continuar sua jornada.' },
      { title: '📖 Sua história inglesa continua', body: '{name}, próximo capítulo em poucos minutos.' },
      { title: '🎯 Lembrou do inglês?', body: '{name}, uma semana passou. Bora botar em dia?' },
    ],
    en: [
      { title: '🌱 Your progress is waiting', body: '{name}, you have {xp} XP saved up. Let\'s keep going?' },
      { title: '✨ Been a week', body: '{name}, Charlotte wants to continue your journey.' },
      { title: '📖 Your English story continues', body: '{name}, next chapter just a few minutes away.' },
      { title: '🎯 Thinking about English?', body: '{name}, a week passed. Let\'s catch up?' },
    ],
  },
  reengagement_14d: {
    pt: [
      { title: '💙 Não desista agora', body: '{name}, uma sessão curta hoje faz toda a diferença.' },
      { title: '🔥 Sua jornada está pausada', body: 'Volta, {name}. A Charlotte está aqui.' },
      { title: '🌊 2 semanas passaram', body: '{name}, o que você construiu ainda espera você.' },
      { title: '☀️ Bora reacender?', body: '{name}, o caminho está aberto quando quiser voltar.' },
    ],
    en: [
      { title: '💙 Don\'t give up now', body: '{name}, one short session today makes all the difference.' },
      { title: '🔥 Your journey is on pause', body: 'Come back, {name}. Charlotte is here.' },
      { title: '🌊 2 weeks have passed', body: '{name}, what you built is still waiting for you.' },
      { title: '☀️ Light it up again?', body: '{name}, the path is open whenever you\'re ready.' },
    ],
  },
  reengagement_30d: {
    pt: [
      { title: '🎁 Uma mensagem especial pra você', body: '{name}, a Charlotte preparou algo. Abra o app?' },
      { title: '💫 Ainda dá tempo de voltar', body: 'Seu inglês continua esperando, {name}. Só você começa de novo.' },
      { title: '🌅 Novo começo disponível', body: '{name}, um mês é só um momento. Retoma hoje?' },
      { title: '💌 Última carta da Charlotte', body: '{name}, a porta segue aberta — quando quiser.' },
    ],
    en: [
      { title: '🎁 A special message for you', body: '{name}, Charlotte prepared something. Open the app?' },
      { title: '💫 Still time to come back', body: 'Your English is waiting, {name}. Only you can restart.' },
      { title: '🌅 New beginning available', body: '{name}, a month is just a moment. Start again today?' },
      { title: '💌 Charlotte\'s last note', body: '{name}, the door stays open — whenever you\'re ready.' },
    ],
  },
};

// ── Hardcoded pools for CORE types that previously had a single template.
// streak_reminder, goal_reminder and xp_milestone emit high-volume daily
// copy; keep multiple variants so the same message never hits a user more
// than once in a short window. Placeholders: {name}, {streak}, {missingXp},
// {milestone}.
const CORE_TEMPLATES: Record<string, ReengTemplates> = {
  streak_reminder: {
    pt: [
      { title: '🔥 Streak em risco!', body: 'Sua sequência de {streakDays} está em risco. Pratique agora com a Charlotte!' },
      { title: '⏰ Última chance hoje', body: '{name}, sua sequência de {streakDays} merece continuar. Uma sessão curta agora salva.' },
      { title: '🔥 Não quebra sua sequência', body: '{name}, cada dia constrói o próximo. {streakDays} esperando você.' },
      { title: '💪 {streakDays} de orgulho', body: '{name}, mantém o ritmo. Poucos minutinhos fazem toda a diferença.' },
      { title: '⚡ Mantenha a chama', body: '{name}, sua sequência de {streakDays} merece mais um hoje.' },
      { title: '🌟 Segura esse ritmo', body: '{streakDays}, {name}. Não vamos deixar esfriar agora.' },
    ],
    en: [
      { title: '🔥 Streak at risk!', body: 'Your {streak}-day streak is at risk. Practice with Charlotte now!' },
      { title: '⏰ Last chance today', body: '{name}, your streak deserves to continue. A quick session now saves it.' },
      { title: '🔥 Don\'t break the chain', body: '{name}, each day builds the next. {streakDays} waiting for you.' },
      { title: '💪 {streakDays} of pride', body: '{name}, keep the rhythm. A few minutes make all the difference.' },
      { title: '⚡ Keep the fire going', body: '{name}, your {streak}-day streak deserves one more today.' },
      { title: '🌟 Hold the momentum', body: '{streakDays}, {name}. Let\'s not let it cool down now.' },
    ],
  },

  xp_milestone: {
    pt: [
      { title: '🎉 Marco alcançado!', body: '{name} chegou a {milestone} XP! Continue praticando!' },
      { title: '🏆 {milestone} XP conquistados', body: '{name}, que conquista! Vamos pro próximo nível.' },
      { title: '✨ {milestone} XP, nada mal', body: '{name}, você passou mais uma fronteira. Parabéns!' },
      { title: '🌟 Marco {milestone} XP desbloqueado', body: '{name}, segue firme. O próximo marco já tá aparecendo no horizonte.' },
    ],
    en: [
      { title: '🎉 Milestone reached!', body: '{name} hit {milestone} XP! Keep practicing!' },
      { title: '🏆 {milestone} XP earned', body: '{name}, what an achievement! On to the next level.' },
      { title: '✨ {milestone} XP, not bad at all', body: '{name}, you crossed another line. Congrats!' },
      { title: '🌟 {milestone} XP milestone unlocked', body: '{name}, keep going. The next milestone is already on the horizon.' },
    ],
  },
};

// Generic pool picker: respects novelty decay (excludeHashes of variants the
// user has received recently) and returns both the rendered message and the
// variant_hash so the caller can log it.
function pickFromPool(
  pool: { title: string; body: string }[],
  vars: Record<string, any>,
  excludeHashes: Set<string> = new Set(),
): { msg: { title: string; body: string }; hash: string } | null {
  if (!pool.length) return null;
  const eligible = pool.filter(t => !excludeHashes.has(variantHash(t)));
  const source = eligible.length > 0 ? eligible : pool;
  const tpl = source[Math.floor(Math.random() * source.length)];
  return { msg: renderTemplate(tpl, vars), hash: variantHash(tpl) };
}

function pickReengTemplate(
  type: string,
  isNovice: boolean,
  vars: Record<string, any>,
  excludeHashes: Set<string> = new Set(),
): { msg: { title: string; body: string }; hash: string } | null {
  // Prefer GPT pool if available (set by dispatcher during the run), else
  // fall back to hardcoded pool from ENGAGEMENT_TEMPLATES.
  const gpt = getEngagementGptPool(type, isNovice);
  if (gpt && gpt.length > 0) {
    const picked = pickFromPool(gpt, vars, excludeHashes);
    if (picked) return picked;
  }
  const set = ENGAGEMENT_TEMPLATES[type];
  if (!set) return null;
  const pool = isNovice ? set.pt : set.en;
  return pickFromPool(pool, vars, excludeHashes);
}

function pickCoreTemplate(
  type: 'streak_reminder' | 'goal_reminder' | 'xp_milestone',
  isNovice: boolean,
  vars: Record<string, any>,
  excludeHashes: Set<string> = new Set(),
): { msg: { title: string; body: string }; hash: string } | null {
  const set = CORE_TEMPLATES[type];
  if (!set) return null;
  const pool = isNovice ? set.pt : set.en;
  return pickFromPool(pool, vars, excludeHashes);
}

// ─ Signal detection ─────────────────────────────────────────────────────────
// Returns the single highest-priority engagement type that applies to the
// user at this instant (their current local hour), or null if none.
function detectEngagementSignal(
  user: EngagementUser,
  now: Date,
): { type: NotificationType['id']; vars: Record<string, any> } | null {
  const tz = user.timezone || DEFAULT_TZ;
  const localHour = localHourInTz(now, tz);
  const localDay  = localDayInTz(now, tz);
  const firstName = user.name?.split(/[\s\-]+/)[0] ?? 'there';
  const isNovice  = pushIsPt(user); // true = português

  // Fora da janela das 9h às 21h (horário do aluno) nenhum sinal dispara. Vale também para o
  // "oi da Charlotte" (micro_checkin), cujo horário é dinâmico: se cair fora, não sai naquele dia.
  if (inQuietHours(tz, now)) return null;

  // Iterate priority order; return first matching signal.
  for (const type of ENGAGEMENT_PRIORITY) {
    // Institutional users are admin-managed — skip revenue + winback
    if (user.is_institutional && (
      type === 'trial_ending_72h' || type === 'trial_ending_24h' ||
      type === 'sub_expired_1d'   || type.startsWith('reengagement_')
    )) continue;

    switch (type) {
      case 'sub_expired_1d': {
        if (user.subscription_status !== 'expired' || !user.subscription_expires_at) break;
        const expiredAt = new Date(user.subscription_expires_at);
        const days = daysBetweenUtc(expiredAt, now);
        if (days !== 1) break;
        if (localHour !== ENGAGEMENT_TARGET_HOUR.sub_expired_1d) break;
        return { type, vars: { name: firstName, isNovice } };
      }
      case 'trial_ending_24h':
      case 'trial_ending_72h': {
        if (!user.trial_ends_at) break;
        const endsAt = new Date(user.trial_ends_at);
        const hoursLeft = (endsAt.getTime() - now.getTime()) / 3600000;
        const targetBand = type === 'trial_ending_24h' ? [12, 36] : [60, 84];
        if (hoursLeft < targetBand[0] || hoursLeft > targetBand[1]) break;
        if (localHour !== ENGAGEMENT_TARGET_HOUR[type]) break;
        return { type, vars: { name: firstName, isNovice } };
      }
      case 'streak_saver': {
        // Yesterday still had streak ≥ 3, today not practiced, we're at 20h local.
        if (user.previous_streak_days < 3) break;
        if (user.practiced_today) break;
        if (localHour !== ENGAGEMENT_TARGET_HOUR.streak_saver) break;
        return { type, vars: { name: firstName, streak: user.streak_days || user.previous_streak_days, isNovice } };
      }
      case 'streak_milestone_ahead': {
        // Tomorrow user would hit a 7/30/100 day milestone.
        const MS = [7, 30, 50, 100, 200, 365, 500, 730, 1000];
        const upcoming = MS.find(m => user.streak_days === m - 1);
        if (!upcoming) break;
        if (localHour !== ENGAGEMENT_TARGET_HOUR.streak_milestone_ahead) break;
        return { type, vars: { name: firstName, days: upcoming, isNovice } };
      }
      case 'streak_broken': {
        // User had a streak ≥ 7 as of yesterday, now 0 → fire noon today.
        if (user.previous_streak_days < 7) break;
        if (user.streak_days > 0) break;
        if (localHour !== ENGAGEMENT_TARGET_HOUR.streak_broken) break;
        return { type, vars: { name: firstName, isNovice } };
      }
      case 'reengagement_30d':
      case 'reengagement_14d':
      case 'reengagement_7d':
      case 'reengagement_3d': {
        if (!user.last_practice_at) break;
        const days = daysBetweenUtc(new Date(user.last_practice_at), now);
        const targetDays =
          type === 'reengagement_30d' ? 30 :
          type === 'reengagement_14d' ? 14 :
          type === 'reengagement_7d'  ? 7  :
          3;
        // Exact-day fire. After 30d we stop (dispatched at priority top,
        // so 30d fires once and future days won't — no 31d/32d push).
        if (days !== targetDays) break;
        if (localHour !== ENGAGEMENT_TARGET_HOUR[type]) break;
        return { type, vars: { name: firstName, xp: user.total_xp, days, isNovice } };
      }
      case 'level_imminent': {
        const next = nextXpMilestone(user.total_xp);
        if (!next || next.delta > 30) break;
        if (localHour !== ENGAGEMENT_TARGET_HOUR.level_imminent) break;
        return { type, vars: { name: firstName, milestone: next.value, missingXp: next.delta, isNovice } };
      }
      case 'cadence_drop': {
        // This week ≥ 1 practice but ≤ 60% of previous 4-week avg, and we've
        // made it to noon without enough activity. Avoid false positives when
        // the avg itself is tiny.
        const avg = user.practices_prev_4weeks_avg;
        if (avg < 3) break;
        if (user.practices_this_week >= avg * 0.6) break;
        if (!user.last_practice_at) break;
        if (daysBetweenUtc(new Date(user.last_practice_at), now) < 2) break;
        if (localHour !== ENGAGEMENT_TARGET_HOUR.cadence_drop) break;
        return { type, vars: { name: firstName, isNovice } };
      }
      case 'micro_checkin': {
        // User's usual practice hour has passed by ≥ 2h and they still have
        // not practiced today. Keeps the "Charlotte is around" feeling.
        // Quem escolheu o horário do lembrete no Perfil recebe só o lembrete nessa hora, sem o "oi".
        if (user.reminder_hour != null) break;
        const usual = user.usual_hour;
        if (usual == null) break;
        if (user.practiced_today) break;
        const want = (usual + 2) % 24;
        if (localHour !== want) break;
        return { type, vars: { name: firstName, isNovice } };
      }
      case 'weekly_recap': {
        if (localDay !== 0) break; // Sunday in Intl = 0
        if (localHour !== ENGAGEMENT_TARGET_HOUR.weekly_recap) break;
        // Only fire for users who practiced at least once this week — otherwise
        // a 'xp: 0' recap is demoralising.
        if (user.practices_this_week === 0) break;
        // Approx: cumulative today-week XP is hard without extra query; show total_xp as
        // a proxy for "progress so far". Good enough for a Sunday evening nudge.
        return { type, vars: { name: firstName, xp: user.total_xp, isNovice } };
      }
      case 'charlotte_checkin': {
        if (localDay !== 2 && localDay !== 4) break; // Tue or Thu
        if (localHour !== ENGAGEMENT_TARGET_HOUR.charlotte_checkin) break;
        // Only for users who practiced in the last 4 days (still warm).
        if (!user.last_practice_at) break;
        if (daysBetweenUtc(new Date(user.last_practice_at), now) > 4) break;
        return { type, vars: { name: firstName, isNovice } };
      }
    }
  }
  return null;
}

// ─ Main sender ─────────────────────────────────────────────────────────────
export async function sendEngagementPushes(supabase: any, shard: PushShard = ALL): Promise<void> {
  console.log('🎯 [Expo] Engagement dispatcher starting...');
  try {
    const now = new Date();

    // 1. Candidatos com as contas feitas no banco (public.push_engagement_candidates): alunos com push,
    //    dentro da janela das 9h às 21h no fuso deles, com sequência viva, XP, práticas de hoje, da semana
    //    e das 3 semanas antes, hora mais comum de prática e se já receberam push de engajamento hoje.
    //    Antes baixava todos os alunos e 4 semanas de práticas a cada hora.
    const rows = await readAllRetry<any>('candidatos do engajamento', () => supabase
      .rpc('push_engagement_candidates', { p_types: [...ENGAGEMENT_TYPES], ...shardArgs(shard), p_now: now.toISOString() })
      .order('id'));

    // 2. Build EngagementUser per candidate + run signal detection.
    type Plan = { user: EngagementUser; type: NotificationType['id']; vars: Record<string, any> };
    const plans: Plan[] = [];
    for (const raw of rows) {
      if (raw.engaged_today) continue; // no máximo 1 push de engajamento por dia, de qualquer tipo
      const eu: EngagementUser = {
        id: raw.id,
        name: raw.name,
        expo_push_token: raw.expo_push_token,
        charlotte_level: raw.charlotte_level,
        app_language: raw.app_language ?? null,
        timezone: raw.timezone,
        last_practice_at: raw.last_practice_at,
        trial_ends_at: raw.trial_ends_at,
        subscription_status: raw.subscription_status,
        subscription_expires_at: raw.subscription_expires_at,
        is_institutional: raw.is_institutional,
        reminder_hour: raw.reminder_hour ?? null,
        total_xp: raw.total_xp ?? 0,
        streak_days: raw.streak_days ?? 0,
        practiced_today: !!raw.practiced_today,
        practices_this_week: raw.practices_this_week ?? 0,
        practices_prev_4weeks_avg: (raw.practices_prev_4weeks ?? 0) / 4,
        usual_hour: raw.usual_hour ?? null,
        previous_streak_days: raw.streak_days ?? 0, // a sequência só zera no dia seguinte à falta
      };

      const signal = detectEngagementSignal(eu, now);
      if (signal) plans.push({ user: eu, type: signal.type, vars: signal.vars });
    }

    if (!plans.length) {
      console.log('🎯 [Engagement] no signals fired this hour');
      return;
    }

    // 7. Drop users at frequency cap for that specific type.
    const byType = new Map<NotificationType['id'], Plan[]>();
    for (const p of plans) {
      const arr = byType.get(p.type) ?? [];
      arr.push(p);
      byType.set(p.type, arr);
    }
    const finalPlans: Plan[] = [];
    for (const [type, ps] of byType) {
      const allowed = await filterFrequencyCap(supabase, ps.map(p => p.user.id), type);
      const allowSet = new Set(allowed);
      for (const p of ps) if (allowSet.has(p.user.id)) finalPlans.push(p);
    }
    if (!finalPlans.length) return;

    // 8. Render + batch-send per type so logRnPushes writes the right rows.
    const byTypeFinal = new Map<NotificationType['id'], Plan[]>();
    for (const p of finalPlans) {
      const arr = byTypeFinal.get(p.type) ?? [];
      arr.push(p);
      byTypeFinal.set(p.type, arr);
    }

    // 8a. Warm GPT pools for the critical types that will actually be sent
    //     this run. generateEngagementGptPool is a no-op for types not in
    //     GPT_ENGAGEMENT_TYPES, and the warm step respects per-locale need.
    const gptWarmInputs: { type: string; needsPt: boolean; needsEn: boolean }[] = [];
    for (const [type, ps] of byTypeFinal) {
      const needsPt = ps.some(p => pushIsPt(p.user));
      const needsEn = ps.some(p => !pushIsPt(p.user));
      gptWarmInputs.push({ type, needsPt, needsEn });
    }
    await warmEngagementGptPools(gptWarmInputs);

    // 8b. Fetch recent variant hashes per user per type for novelty decay.
    //     Batched once per type so the loop renders quickly.
    const recentHashesByType = new Map<NotificationType['id'], Map<string, Set<string>>>();
    for (const [type, ps] of byTypeFinal) {
      const hashes = await fetchRecentVariantHashes(
        supabase,
        ps.map(p => p.user.id),
        type,
      );
      recentHashesByType.set(type, hashes);
    }

    for (const [type, ps] of byTypeFinal) {
      const messages: ExpoMessage[] = [];
      const logRows: any[] = [];
      const hashesForType = recentHashesByType.get(type) ?? new Map();
      for (const p of ps) {
        const picked = pickReengTemplate(
          type,
          pushIsPt(p.user),
          p.vars,
          hashesForType.get(p.user.id) ?? new Set(),
        );
        if (!picked) continue;
        messages.push({
          to: p.user.expo_push_token,
          title: picked.msg.title,
          body:  picked.msg.body,
          data:  { screen: 'chat', type },
          sound: 'default',
          priority: 'high',
        });
        logRows.push({
          userId: p.user.id,
          type,
          variantHash: picked.hash,
          title: picked.msg.title,
          body:  picked.msg.body,
        });
      }
      if (!messages.length) continue;
      const { sent, errors } = await sendExpoPush(messages, supabase);
      console.log(`✅ [Engagement] ${type}: ${sent} sent, ${errors} errors`);
      await logRnPushes(supabase, logRows);
    }
  } catch (e) {
    console.error('❌ [Engagement] dispatcher error:', e);
  }
}


// ── Estudar junto: competição da dupla ───────────────────────────────────────
// Às 19h (hora local), para quem tem dupla e ainda não estudou hoje:
//  - dupla na frente no XP da semana  -> "Fulano já fez X XP, você está Y atrás"
//  - aluno na frente, mas a dupla estudou hoje e está a <= 30 XP -> "Fulano está chegando"
// Mensagens prontas, sem gênero, no idioma do aparelho; 1 por dia; sem repetir a última frase.
type BuddyVars = { buddy: string; xp: number; diff: number };
const BUDDY_BEHIND: Array<{ id: string; pt: (v: BuddyVars) => [string, string]; en: (v: BuddyVars) => [string, string] }> = [
  { id: 'b1', pt: v => [`${v.buddy} já fez ${v.xp} XP esta semana`, `Você está ${v.diff} XP atrás. Uma lição rápida e vocês ficam lado a lado.`],
              en: v => [`${v.buddy} already has ${v.xp} XP this week`, `You're ${v.diff} XP behind. One quick lesson and you're side by side.`] },
  { id: 'b2', pt: v => [`${v.buddy} está na frente`, `São ${v.diff} XP de vantagem nesta semana. Bora mostrar do que você é capaz?`],
              en: v => [`${v.buddy} is ahead`, `${v.diff} XP ahead this week. Ready to show what you can do?`] },
  { id: 'b3', pt: v => ['Corre que ainda dá tempo!', `${v.buddy} abriu ${v.diff} XP de vantagem. Uma prática hoje já encurta essa distância.`],
              en: v => ["Hurry, there's still time!", `${v.buddy} is ${v.diff} XP ahead. One practice today closes the gap.`] },
  { id: 'b4', pt: v => [`${v.buddy} não para`, 'Segue somando XP esta semana. E você, vem junto?'],
              en: v => ["Your buddy isn't stopping", `${v.buddy} keeps adding XP this week. Coming along?`] },
];
const BUDDY_CLOSING: Array<{ id: string; pt: (v: BuddyVars) => [string, string]; en: (v: BuddyVars) => [string, string] }> = [
  { id: 'c1', pt: v => [`${v.buddy} está chegando`, `Só ${v.diff} XP atrás de você. Uma lição hoje garante a liderança.`],
              en: v => [`${v.buddy} is catching up`, `Only ${v.diff} XP behind you. One lesson today keeps you in the lead.`] },
  { id: 'c2', pt: v => ['Sua liderança está em jogo', `${v.buddy} estudou hoje e encostou em você. Bora manter a frente?`],
              en: v => ['Your lead is at stake', `${v.buddy} studied today and is right behind you. Keep the lead?`] },
];

function localDateInTz(utc: Date, tz: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(utc);
  } catch {
    return new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(utc);
  }
}

/** Segunda-feira 00:00 de Brasília, em ISO UTC (mesma semana da tela Estudar junto). */
function buddyWeekStartIso(): string {
  const now = new Date(Date.now() - 3 * 3600000);
  const dow = (now.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - dow) + 3 * 3600000).toISOString();
}

export async function sendBuddyRivalry(supabase: any): Promise<void> {
  try {
    const pairs = await allFriendPairs(); // convite + amigos da busca
    if (!pairs.length) return;
    const buddiesOf = new Map<string, Set<string>>();
    for (const [a, b] of pairs) {
      if (!buddiesOf.has(a)) buddiesOf.set(a, new Set());
      if (!buddiesOf.has(b)) buddiesOf.set(b, new Set());
      buddiesOf.get(a)!.add(b);
      buddiesOf.get(b)!.add(a);
    }
    const everyone = [...buddiesOf.keys()];
    const allowed = await filterFrequencyCap(supabase, everyone, 'buddy_rivalry');
    const candidates = usersAtLocalHour(await fetchCharlotteUsers(supabase, allowed), TARGET_HOUR_BUDDY);
    if (!candidates.length) return;

    const [practices, progress, names] = await Promise.all([
      readIn<any>('práticas dos amigos', everyone, c => supabase.from('charlotte_practices').select('id, user_id, xp_earned, created_at').in('user_id', c).gte('created_at', buddyWeekStartIso()).order('id')),
      readIn<any>('prática dos amigos', everyone, c => supabase.from('charlotte_progress').select('user_id, last_practice_date').in('user_id', c).order('user_id')),
      readIn<any>('nomes dos amigos', everyone, c => supabase.from('charlotte_users').select('id, name').in('id', c).order('id')),
    ]);
    const weekXp = new Map<string, number>();
    const lastPracticeAt = new Map<string, number>();
    for (const r of (practices ?? []) as { user_id: string; xp_earned: number | null; created_at: string }[]) {
      weekXp.set(r.user_id, (weekXp.get(r.user_id) ?? 0) + (r.xp_earned ?? 0));
      lastPracticeAt.set(r.user_id, Math.max(lastPracticeAt.get(r.user_id) ?? 0, new Date(r.created_at).getTime()));
    }
    const lastDate = new Map(((progress ?? []) as { user_id: string; last_practice_date: string | null }[]).map(p => [p.user_id, p.last_practice_date]));
    const nameOf = new Map(((names ?? []) as { id: string; name: string | null }[]).map(n => [n.id, (n.name ?? '').trim().split(/\s+/)[0] || null]));

    const recent = await fetchRecentVariantHashes(supabase, candidates.map(u => u.id), 'buddy_rivalry');
    const messages: ExpoMessage[] = [];
    const senders: Array<{ id: string; hash: string }> = [];
    const now = new Date();
    for (const u of candidates) {
      const tz = u.timezone || DEFAULT_TZ;
      const today = localDateInTz(now, tz);
      if (lastDate.get(u.id) === today) continue; // já estudou hoje: nada de cobrança
      const mine = weekXp.get(u.id) ?? 0;
      let pick: { buddy: string; xp: number; diff: number; mode: 'behind' | 'closing' } | null = null;
      for (const b of buddiesOf.get(u.id) ?? []) {
        const name = nameOf.get(b);
        if (!name) continue;
        const theirs = weekXp.get(b) ?? 0;
        if (theirs > mine && theirs >= 20) {
          if (!pick || pick.mode !== 'behind' || theirs - mine > pick.diff) pick = { buddy: name, xp: theirs, diff: theirs - mine, mode: 'behind' };
        } else if (!pick && mine > theirs && mine - theirs <= 30 && localDateInTz(new Date(lastPracticeAt.get(b) ?? 0), tz) === today) {
          pick = { buddy: name, xp: theirs, diff: mine - theirs, mode: 'closing' };
        }
      }
      if (!pick) continue;
      const pool = pick.mode === 'behind' ? BUDDY_BEHIND : BUDDY_CLOSING;
      const seen = recent.get(u.id) ?? new Set<string>();
      const options = pool.filter(t => !seen.has(t.id));
      const tpl = (options.length ? options : pool)[Math.floor(Math.random() * (options.length || pool.length))];
      const [title, body] = pushIsPt(u) ? tpl.pt(pick) : tpl.en(pick);
      messages.push({ to: u.expo_push_token, title, body, data: { screen: 'study-together', type: 'buddy_rivalry' }, sound: 'default', priority: 'high' });
      senders.push({ id: u.id, hash: tpl.id });
    }
    if (!messages.length) return;
    const { sent, errors } = await sendExpoPush(messages, supabase);
    console.log(`[Expo] Buddy rivalry: ${sent} sent, ${errors} errors`);
    await logRnPushes(supabase, senders.map((s2, i) => ({ userId: s2.id, type: 'buddy_rivalry', variantHash: s2.hash, title: messages[i].title, body: messages[i].body })));
  } catch (e) {
    console.error('[Expo] Buddy rivalry error:', e);
  }
}

// ── Degustação: fluxo próprio de push ────────────────────────────────────────
// Quem está na degustação (conta sem plano) não recebe os avisos genéricos (filterFrequencyCap os
// tira) e ganha esta sequência, no máximo 1 por dia, na hora do lembrete do aluno (padrão 11h):
//   dias 2 a 4: o tópico grátis do dia está liberado (ou, se não estudou ontem, um lembrete leve);
//   dia 5: último dia da degustação; dia 6: acabou, com o convite para os 7 dias grátis;
//   dia 9: última lembrança do teste grátis. Depois disso, nada.
const TASTE_COPY: Record<'taste_daily' | 'taste_last' | 'taste_nudge' | 'taste_ended' | 'taste_offer', { pt: MsgTemplate; en: MsgTemplate }> = {
  taste_daily: {
    pt: { title: 'Seu tópico de hoje chegou', body: '{name}, mais um tópico grátis da trilha está liberado. Leva poucos minutos.' },
    en: { title: "Today's topic is here", body: '{name}, a new free topic is unlocked on your path. It only takes a few minutes.' },
  },
  taste_last: {
    pt: { title: 'Último tópico grátis', body: '{name}, hoje é o último dia da sua degustação. Seu tópico já está liberado.' },
    en: { title: 'Last free topic', body: "{name}, today is the last day of your free taste. Your topic is ready." },
  },
  taste_nudge: {
    pt: { title: 'Seu tópico grátis está esperando', body: '{name}, ele continua liberado. Cinco minutinhos hoje já contam.' },
    en: { title: 'Your free topic is waiting', body: "{name}, it's still unlocked. Five minutes today already count." },
  },
  taste_ended: {
    pt: { title: 'Sua degustação terminou', body: '{name}, gostou? Comece os 7 dias grátis e siga na trilha, no chat e nas ligações.' },
    en: { title: 'Your free taste is over', body: '{name}, enjoyed it? Start your 7-day free trial and keep going.' },
  },
  taste_offer: {
    pt: { title: 'Seus 7 dias grátis continuam disponíveis', body: '{name}, dá para voltar de onde parou. Sem cobrança nos 7 primeiros dias.' },
    en: { title: 'Your 7-day free trial is still available', body: '{name}, pick up where you left off. No charge for the first 7 days.' },
  },
};

// Primeiros passos (quem começa do zero): do dia 2 ao 5 o aviso diz o nome da unidade do dia (dia N = PN0N).
// Títulos iguais aos de docs/curriculum/v2/prenovice/M01-primeiros-passos.md.
const PRENOVICE_DAY_UNIT: Record<number, { pt: string; en: string }> = {
  2: { pt: 'Por favor e obrigado', en: 'Please and thank you' },
  3: { pt: 'Meu nome é...', en: 'My name is...' },
  4: { pt: 'Não entendi!', en: "I don't understand!" },
  5: { pt: 'Tudo bem?', en: 'How are you?' },
};
function prenoviceTasteCopy(day: number, isPt: boolean, studiedYesterday: boolean): MsgTemplate | null {
  const unit = PRENOVICE_DAY_UNIT[day];
  if (!unit) return null;
  if (isPt) {
    return {
      title: `Aula de hoje: ${unit.pt}`,
      body: day === TASTE_DAYS
        ? '{name}, é o último dia da sua degustação. A aula de hoje dos Primeiros passos já está liberada.'
        : studiedYesterday
          ? '{name}, a próxima aula dos Primeiros passos está liberada. Leva uns 5 minutos.'
          : '{name}, a próxima aula dos Primeiros passos está esperando. Cinco minutinhos hoje já contam.',
    };
  }
  return {
    title: `Today's lesson: ${unit.en}`,
    body: day === TASTE_DAYS
      ? "{name}, it's the last day of your free taste. Today's First Steps lesson is ready."
      : "{name}, your next First Steps lesson is ready. It takes about 5 minutes.",
  };
}

export async function sendTastePushes(supabase: any): Promise<void> {
  try {
    const since = new Date(Date.now() - 12 * 86400000).toISOString();
    const rows = await readAll<any>('degustação', () => supabase
      .from('charlotte_users')
      .select('id, name, expo_push_token, charlotte_level, app_language, timezone, reminder_hour, created_at, subscription_status, is_institutional, start_from_zero')
      .or('subscription_status.is.null,subscription_status.eq.none')
      .not('is_institutional', 'is', true)
      .not('expo_push_token', 'is', null)
      .gte('created_at', since)
      .order('id'));

    const now = new Date();
    const atHour = rows.filter((u: any) =>
      u.expo_push_token?.startsWith('ExponentPushToken[')
      && localHourInTz(now, u.timezone || DEFAULT_TZ) === (u.reminder_hour ?? TARGET_HOUR_DAILY));
    if (!atHour.length) return;

    // Um push da degustação por dia, qualquer que seja o tipo.
    const ids = atHour.map((u: any) => String(u.id));
    const recent = await readIn<{ user_id: string }>('degustação de hoje', ids, c => supabase.from('notification_logs').select('id, user_id')
      .in('user_id', c).like('notification_type', 'taste_%').gte('created_at', new Date(Date.now() - 20 * 3600000).toISOString()).order('id'));
    const already = new Set(recent.map(r => String(r.user_id)));

    const prog = await readIn<any>('prática da degustação', ids, c => supabase.from('charlotte_progress').select('user_id, last_practice_date').in('user_id', c).order('user_id'));
    const lastPractice = new Map((prog as { user_id: string; last_practice_date: string | null }[]).map(r => [String(r.user_id), r.last_practice_date]));

    const plan: { u: any; type: NotificationType['id']; copy: keyof typeof TASTE_COPY; tpl?: MsgTemplate | null }[] = [];
    for (const u of atHour) {
      if (already.has(String(u.id))) continue;
      const day = tasteDay(u.created_at, now.getTime());
      const yesterday = new Intl.DateTimeFormat('en-CA', { timeZone: u.timezone || DEFAULT_TZ }).format(new Date(now.getTime() - 86400000));
      const studiedYesterday = (lastPractice.get(String(u.id)) ?? '') >= yesterday;
      const pre = u.start_from_zero ? prenoviceTasteCopy(day, pushIsPt(u), studiedYesterday) : null;
      if (day >= 2 && day < TASTE_DAYS) plan.push({ u, type: studiedYesterday ? 'taste_daily' : 'taste_nudge', copy: studiedYesterday ? 'taste_daily' : 'taste_nudge', tpl: pre });
      else if (day === TASTE_DAYS) plan.push({ u, type: 'taste_daily', copy: 'taste_last', tpl: pre });
      else if (day === TASTE_DAYS + 1) plan.push({ u, type: 'taste_ended', copy: 'taste_ended' });
      else if (day === TASTE_DAYS + 4) plan.push({ u, type: 'taste_offer', copy: 'taste_offer' });
    }
    if (!plan.length) return;

    const messages: ExpoMessage[] = plan.map(({ u, type, copy, tpl: pre }) => {
      const firstName = u.name?.split(/[\s\-]+/)[0] || (pushIsPt(u) ? 'Oi' : 'Hi');
      const tpl = pre ?? TASTE_COPY[copy][pushIsPt(u) ? 'pt' : 'en'];
      return {
        to: u.expo_push_token, title: tpl.title, body: tpl.body.replace('{name}', firstName),
        data: { type }, sound: 'default', priority: 'high',
      };
    });
    const { sent, errors } = await sendExpoPush(messages, supabase);
    console.log(`✅ [Expo] Degustação: ${sent} enviados, ${errors} erros`);
    await logRnPushes(supabase, plan.map((p, i) => ({ userId: p.u.id, type: p.type, title: messages[i].title, body: messages[i].body })));
  } catch (e) {
    console.error('❌ [Expo] taste push error:', e);
  }
}

// ── Ranking da semana: subiu, perdeu, risco de perder e venceu a semana ──────
// Roda de hora em hora; cada aluno é avaliado às 19h do fuso dele (segunda 10h para "venceu a semana").
// Compara com a foto do dia anterior na mesma hora (ranking_snapshots) e manda no máximo 1 aviso de
// ranking por dia: perdeu > subiu > risco. Só o top 3 de cada nível. Contas fora do ranking não entram.
const TARGET_HOUR_RANK = 19;
const TARGET_HOUR_WEEK_WON = 10;
const RANK_THREAT_XP = 100; // menos que isso de distância = cerca de um dia de estudo
const LEVEL_NAME: Record<string, string> = { Novice: 'Novice', Inter: 'Intermediate', Advanced: 'Advanced' };

export async function sendRankingPushes(supabase: any): Promise<void> {
  try {
    // A foto do ranking (ranking_snapshots) tem RLS sem política: só a chave de serviço lê e grava.
    // O agendador passa o cliente público, que funciona para o resto (views e RPCs), mas não para ela.
    const admin = getSupabaseAdmin();
    const now = new Date();
    const plan: { userId: string; token: string; type: NotificationType['id']; title: string; body: string }[] = [];
    const snaps: { day: string; scope: string; level: string; user_id: string; pos: number; xp: number }[] = [];

    for (const level of ['Novice', 'Inter', 'Advanced']) {
      const { data: rows } = await supabase.rpc('weekly_ranking', { p_level: level });
      const list = ((rows ?? []) as { user_id: string; name: string | null; week_xp: number; pos: number }[])
        .map(r => ({ id: String(r.user_id), name: r.name, xp: Number(r.week_xp), pos: Number(r.pos) }));
      const ids = list.slice(0, 6).map(r => r.id);
      if (!ids.length) continue;
      const { data: users } = await supabase.from('charlotte_users')
        .select('id, name, expo_push_token, timezone, app_language, charlotte_level').in('id', ids);
      const uMap = new Map(((users ?? []) as any[]).map(u => [String(u.id), u]));
      // Foto de ontem deste nível. Sem foto (primeiro dia), não dá para dizer quem subiu ou caiu.
      const yBrt = new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_TZ }).format(new Date(now.getTime() - 86400000));
      const { data: ySnap } = await admin.from('ranking_snapshots').select('user_id, pos').eq('day', yBrt).eq('scope', 'week').eq('level', level);
      const prevMap = new Map(((ySnap ?? []) as { user_id: string; pos: number }[]).map(r => [String(r.user_id), r.pos]));

      for (const r of list.slice(0, 4)) {
        const u: any = uMap.get(r.id);
        if (!u) continue;
        const tz = u.timezone || DEFAULT_TZ;
        const hour = localHourInTz(now, tz);
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now);
        if (hour !== TARGET_HOUR_RANK) continue;
        snaps.push({ day: today, scope: 'week', level, user_id: r.id, pos: r.pos, xp: r.xp });
        if (r.pos > 3 || !u.expo_push_token?.startsWith('ExponentPushToken[')) continue;

        const monday = localDayInTz(now, tz) === 1; // semana nova: ontem é de outra semana
        const hasHistory = !monday && prevMap.size > 0;
        // A foto guarda só o top 4: sem linha de ontem = estava abaixo disso.
        const prev = hasHistory ? (prevMap.get(r.id) ?? 99) : null;
        const pt = pushIsPt(u);
        const first = (u.name ?? '').split(/[\s\-]+/)[0] || (pt ? 'Oi' : 'Hi');
        const lv = LEVEL_NAME[level] ?? level;
        const above = list.find(x => x.pos === r.pos - 1);
        const below = list.find(x => x.pos === r.pos + 1);
        const fmt = (n: number) => n.toLocaleString(pt ? 'pt-BR' : 'en-US');

        if (prev != null && prev <= 3 && r.pos > prev && above) {
          const gap = Math.max(1, above.xp - r.xp + 1);
          const who = (above.name ?? '').split(/\s+/)[0] || (pt ? 'Alguém' : 'Someone');
          plan.push({ userId: r.id, token: u.expo_push_token, type: 'rank_lost',
            title: pt ? `${who} passou você no ranking` : `${who} passed you on the leaderboard`,
            body: pt ? `${first}, você caiu para o ${r.pos}º lugar da semana no ${lv}. Faltam ${fmt(gap)} XP para recuperar.`
                     : `${first}, you dropped to #${r.pos} this week in ${lv}. ${fmt(gap)} XP to take it back.` });
        } else if (prev != null && r.pos < prev) {
          plan.push({ userId: r.id, token: u.expo_push_token, type: 'rank_up',
            title: pt ? (r.pos === 1 ? 'Você é o 1º da semana!' : `Você subiu para o ${r.pos}º lugar!`) : (r.pos === 1 ? "You're #1 this week!" : `You moved up to #${r.pos}!`),
            body: pt ? `${first}, você está em ${r.pos}º no ranking da semana do ${lv}. Continue assim até domingo.`
                     : `${first}, you're #${r.pos} on this week's ${lv} leaderboard. Keep it up until Sunday.` });
        } else if (below && r.xp - below.xp < RANK_THREAT_XP) {
          const gap = Math.max(1, r.xp - below.xp);
          plan.push({ userId: r.id, token: u.expo_push_token, type: 'rank_threat',
            title: pt ? `Seu ${r.pos}º lugar está em risco` : `Your #${r.pos} spot is at risk`,
            body: pt ? `${first}, tem gente a ${fmt(gap)} XP de você no ranking da semana do ${lv}. Uma atividade hoje garante.`
                     : `${first}, someone is ${fmt(gap)} XP behind you this week in ${lv}. One activity today keeps you ahead.` });
        }
      }

    }

    // Venceu a semana: lê a foto de domingo de cada nível.
    const { data: winners } = await admin.from('ranking_snapshots').select('user_id, level, xp, day')
      .eq('scope', 'week').eq('pos', 1).gte('day', new Date(now.getTime() - 2 * 86400000).toISOString().slice(0, 10));
    for (const w of (winners ?? []) as { user_id: string; level: string; xp: number; day: string }[]) {
      const { data: u } = await supabase.from('charlotte_users').select('id, name, expo_push_token, timezone, app_language, charlotte_level').eq('id', w.user_id).maybeSingle();
      if (!u || !(u as any).expo_push_token?.startsWith('ExponentPushToken[')) continue;
      const tz = (u as any).timezone || DEFAULT_TZ;
      if (localDayInTz(now, tz) !== 1 || localHourInTz(now, tz) !== TARGET_HOUR_WEEK_WON) continue;
      const sunday = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(now.getTime() - 86400000));
      if (w.day !== sunday) continue;
      const pt = pushIsPt(u);
      const first = ((u as any).name ?? '').split(/[\s\-]+/)[0] || (pt ? 'Oi' : 'Hi');
      const lv = LEVEL_NAME[w.level] ?? w.level;
      plan.push({ userId: w.user_id, token: (u as any).expo_push_token, type: 'rank_week_won',
        title: pt ? 'Você venceu a semana!' : 'You won the week!',
        body: pt ? `${first}, você terminou a semana em 1º no ranking do ${lv}, com ${Number(w.xp).toLocaleString('pt-BR')} XP. A nova semana já começou.`
                 : `${first}, you finished the week #1 on the ${lv} leaderboard with ${Number(w.xp).toLocaleString('en-US')} XP. A new week has started.` });
    }

    if (snaps.length) {
      const { error: snapErr } = await admin.from('ranking_snapshots').upsert(snaps, { onConflict: 'day,scope,level,user_id' });
      if (snapErr) console.error('❌ [Expo] ranking snapshot error:', snapErr.message);
      else console.log(`📸 [Expo] Ranking: foto de ${snaps.length} posições gravada`);
    }
    if (!plan.length) return;

    // 1 aviso de ranking por dia; o de risco no máximo a cada 2 dias.
    const ids = [...new Set(plan.map(p => p.userId))];
    const { data: recent } = await supabase.from('notification_logs').select('user_id, notification_type, created_at')
      .in('user_id', ids).like('notification_type', 'rank_%').gte('created_at', new Date(Date.now() - 2 * 86400000).toISOString());
    const sentToday = new Set<string>(); const threatRecent = new Set<string>();
    for (const r of (recent ?? []) as { user_id: string; notification_type: string; created_at: string }[]) {
      if (Date.now() - new Date(r.created_at).getTime() < 20 * 3600000) sentToday.add(String(r.user_id));
      if (r.notification_type === 'rank_threat') threatRecent.add(String(r.user_id));
    }
    const final = plan.filter((p, i) => !sentToday.has(p.userId) && !(p.type === 'rank_threat' && threatRecent.has(p.userId))
      && plan.findIndex(q => q.userId === p.userId) === i);
    if (!final.length) return;
    const messages: ExpoMessage[] = final.map(p => ({ to: p.token, title: p.title, body: p.body, data: { type: p.type }, sound: 'default', priority: 'high' }));
    const { sent, errors } = await sendExpoPush(messages, supabase);
    console.log(`✅ [Expo] Ranking: ${sent} enviados, ${errors} erros`);
    await logRnPushes(supabase, final.map(p => ({ userId: p.userId, type: p.type, title: p.title, body: p.body })));
  } catch (e) {
    console.error('❌ [Expo] ranking push error:', e);
  }
}

// Fim do teste antigo: push único no dia em que vence (lib/legacy-trial.ts). Respeita o horário de silêncio.
export async function sendLegacyTrialEndedPush(supabase: any, u: { id: string; name: string | null; expo_push_token: string | null; app_language?: string | null; charlotte_level?: string | null; timezone?: string | null }): Promise<void> {
  if (!u.expo_push_token?.startsWith('ExponentPushToken[')) return;
  if (inQuietHours(u.timezone || DEFAULT_TZ)) return;
  const pt = pushIsPt(u as any);
  const first = (u.name ?? '').split(/[\s\-]+/)[0] || (pt ? 'Oi' : 'Hi');
  const title = pt ? 'Seu teste terminou, mas ainda tem mais' : 'Your trial ended, but there is more';
  const body = pt
    ? `${first}, você ainda tem 7 dias grátis na loja. Ou siga na degustação: um tópico novo por dia.`
    : `${first}, you still have a 7-day free trial in the store. Or keep going with one free topic a day.`;
  const { sent } = await sendExpoPush([{ to: u.expo_push_token, title, body, data: { type: 'legacy_trial_ended' }, sound: 'default', priority: 'high' }], supabase);
  if (sent) await logRnPushes(supabase, [{ userId: u.id, type: 'legacy_trial_ended', title, body }]);
}
