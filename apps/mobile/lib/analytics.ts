// lib/analytics.ts
// Analytics leve baseado em Supabase — zero dependências externas, LGPD-compliant.
// Eventos são inseridos em charlotte.analytics_events (tabela criada na migration).
// Fire-and-forget: nunca bloqueia a UI.

import { supabase } from './supabase';
import { Platform } from 'react-native';
import Constants from 'expo-constants';

export type AnalyticsEvent =
  | 'family_call_start' | 'family_call_end' | 'family_call_pause' | 'family_call_resume'
  | 'app_open'
  | 'placement_test_done'
  | 'lesson_started'
  | 'lesson_completed'
  | 'lesson_abandoned'
  | 'screen_view'
  | 'exercise_completed'
  | 'exercise_error'
  | 'chat_message_sent'
  | 'live_voice_started'
  | 'live_voice_ended'
  | 'live_voice_paused_inactivity'
  | 'subscription_purchased'
  | 'subscription_restored'
  | 'paywall_shown'
  | 'taste_call_card_tap'
  | 'lesson_end_call_tap'
  | 'streak_celebration_shown'
  | 'streak_week_opened'
  | 'streak_widget_hint_shown' | 'streak_widget_hint_add' | 'streak_widget_hint_dismiss'
  | 'vocab_review_card_tap'
  | 'vocab_review_card_dismiss'
  | 'streak_protected_card_dismiss'
  | 'call_vocab_shown'
  | 'call_vocab_saved'
  | 'streak_challenge_accepted'
  // Abertura de conta nova (app/(app)/charlotte-intro.tsx)
  | 'welcome_step'
  | 'welcome_voice'
  | 'welcome_skip'
  | 'welcome_done'
  | 'welcome_level' | 'welcome_check' | 'welcome_level_result' // Primeiros passos: "Quanto inglês você já sabe?"
  | 'ja_sei_started' | 'ja_sei_done' | 'route_offer_shown' | 'route_offer_accepted' // Primeiros passos: "Já sei isso" e correção de rota
  | 'welcome_first_lesson_open'
  // Tela antes do Listening & Speaking que vem depois da Gramática (learn-session)
  | 'ls_intro_go'
  | 'ls_intro_later'
  | 'taste_tomorrow_reminder_tap'
  | 'start_here_dismiss'
  | 'pre_stage_done'
  | 'taste_extra_start'        // degustação: "Fazer mais uma atividade grátis" na oferta do fim do tópico
  | 'taste_extra_done'         // terminou a atividade extra (a oferta abre de novo)
  | 'placement_prompt_shown'   // convite do teste de nível (moment: start | topic_done)
  | 'placement_prompt_accepted'
  | 'placement_prompt_declined'
  | 'taste_call_summary_shown' // degustação: resumo no fim da ligação grátis
  | 'taste_call_summary_continue'
  | 'rank_leader_shown'
  | 'rank_leader_share'
  | 'acquisition_answered'
  | 'paywall_dismissed'
  | 'paywall_purchase_tap'
  | 'paywall_purchase_cancelled'
  | 'paywall_purchase_error'
  | 'share_streak'
  | 'share_achievement'
  | 'share_card'
  | 'share_story'
  | 'share_invite_link'
  | 'account_deleted'
  | 'notification_tapped'
  | 'ota_status'
  | 'mic_start';

interface EventProps {
  [key: string]: string | number | boolean | null;
}

let _userId: string | null = null;
let _userLevel: string | null = null;

/** Chamar uma vez após login para associar eventos ao user. */
export function identifyUser(userId: string, level: string): void {
  _userId = userId;
  _userLevel = level;
}

/** Registra um evento (fire-and-forget). */
export function track(event: AnalyticsEvent, props?: EventProps): void {
  if (!_userId) return; // Não registrar eventos anônimos

  const payload = {
    user_id:    _userId,
    event_name: event,
    user_level: _userLevel,
    platform:   Platform.OS,
    app_version: Constants.expoConfig?.version ?? '1.0.0',
    properties: props ? JSON.stringify(props) : null,
  };

  // Fire-and-forget — sem await, sem bloquear
  supabase.from('charlotte_analytics_events').insert(payload)
    .then(({ error }) => {
      if (error) console.warn('[analytics] insert error:', error.message);
    }, () => {}); // silenciar erros de rede
}

/** Atalho para eventos com duração (ex: sessão de live voice). */
export function trackDuration(event: AnalyticsEvent, durationSec: number, props?: EventProps): void {
  track(event, { ...props, duration_seconds: durationSec });
}
