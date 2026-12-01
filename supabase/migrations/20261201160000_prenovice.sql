-- Pré-Novice ("Primeiros passos"), proposta v3 (docs/pre-novice-proposta.md), seções 4 a 6.
-- 1. Colunas novas em charlotte.users (e na view public.charlotte_users, recriada a partir da definição
--    em produção, conferida em 01/12/2026):
--    - start_from_zero: o aluno começa pelos Primeiros passos (o N01 abre depois do PN05).
--    - onboarding_level_answer: resposta de "Quanto inglês você já sabe?" (nada, algumas, conversa, nao_sei).
--    - prenovice_group: teste do Pré-Novice entre quem respondeu "Nada" (prenovice = 85%, control = 15%).
-- 2. guard_user_update: o grupo e a 1ª resposta não mudam depois de gravados (o resto da função é igual
--    à de produção em 01/12/2026).
-- 3. Conquista "Primeiros passos" (concluir Palavras do PN01 ao PN05), tipo novo prenovice_units no
--    rn_award_achievements (o resto da função é igual à de produção em 01/12/2026).
-- O tipo de prática `aula` já está no guard de XP (20261124120000_aula_practice_xp.sql).
begin;
alter table charlotte.users add column if not exists start_from_zero boolean not null default false;
alter table charlotte.users add column if not exists onboarding_level_answer text;
alter table charlotte.users add column if not exists prenovice_group text;
alter table charlotte.users drop constraint if exists users_onboarding_level_answer_check;
alter table charlotte.users add constraint users_onboarding_level_answer_check
  check (onboarding_level_answer is null or onboarding_level_answer in ('nada', 'algumas', 'conversa', 'nao_sei'));
alter table charlotte.users drop constraint if exists users_prenovice_group_check;
alter table charlotte.users add constraint users_prenovice_group_check
  check (prenovice_group is null or prenovice_group in ('prenovice', 'control'));

create or replace view public.charlotte_users with (security_invoker = true) as SELECT users.id,
    users.email,
    users.name,
    users.charlotte_level,
    users.placement_test_done,
    users.first_welcome_done,
    users.is_institutional,
    users.is_active,
    users.subscription_status,
    users.trial_ends_at,
    users.must_change_password,
    users.expo_push_token,
    users.created_at,
    users.updated_at,
    users.live_voice_seconds_used,
    users.live_voice_reset_date,
    users.avatar_url,
    users.timezone,
    users.subscription_product,
    users.subscription_expires_at,
    users.last_practice_at,
    users.beta_features,
    users.is_admin,
    users.last_seen_at,
    users.trial_warning_sent_at,
    users.app_version,
    users.runtime_version,
    users.ota_update_id,
    users.app_platform,
    users.marketing_opt_out,
    users.email_bounced,
    users.live_voice_bonus_seconds,
    users.app_language,
    users.searchable,
    users.username,
    users.active_character,
    users.hide_from_ranking,
    users.reminder_hour,
    users.family_picked_at,
    users.trial_welcome_sent_at,
    users.signup_welcome_sent_at,
    users.streak_celebrated_on,
    users.start_from_zero,
    users.onboarding_level_answer,
    users.prenovice_group
   FROM charlotte.users;

CREATE OR REPLACE FUNCTION charlotte.guard_user_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    return new;
  end if;
  if new.is_institutional is distinct from old.is_institutional
     or new.is_admin is distinct from old.is_admin
     or new.beta_features is distinct from old.beta_features
     or new.trial_ends_at is distinct from old.trial_ends_at
     or new.hide_from_ranking is distinct from old.hide_from_ranking
     or new.email is distinct from old.email
     or new.created_at is distinct from old.created_at
     or new.signup_welcome_sent_at is distinct from old.signup_welcome_sent_at
     or new.trial_welcome_sent_at is distinct from old.trial_welcome_sent_at
     or coalesce(new.live_voice_bonus_seconds, 0) > coalesce(old.live_voice_bonus_seconds, 0) then
    raise exception 'campo protegido da conta';
  end if;

  -- Pré-Novice: o grupo do teste (Primeiros passos x controle) e a 1ª resposta do onboarding não mudam depois.
  if old.prenovice_group is not null then new.prenovice_group := old.prenovice_group; end if;
  if old.onboarding_level_answer is not null then new.onboarding_level_answer := old.onboarding_level_answer; end if;

  new.subscription_status     := old.subscription_status;
  new.subscription_product    := old.subscription_product;
  new.subscription_expires_at := old.subscription_expires_at;
  new.is_active               := old.is_active;

  new.live_voice_seconds_used  := old.live_voice_seconds_used;
  new.live_voice_bonus_seconds := old.live_voice_bonus_seconds;
  new.live_voice_reset_date    := old.live_voice_reset_date;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.rn_award_achievements(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_level      text;
  v_total_xp        int     := 0;
  v_rows            int     := 0;
  v_streak          int     := 0;
  v_total_practices int     := 0;
  v_text_count      int     := 0;
  v_audio_count     int     := 0;
  v_grammar_count   int     := 0;
  v_learn_count     int     := 0;
  v_today_xp        int     := 0;
  v_trail_topics    int     := 0;
  v_trail_v2        int     := 0;
  v_referrals       int     := 0;
  v_rally_wins      int     := 0;
  v_has_photo       boolean := false;
  v_prenovice_units int     := 0;
  v_current_hour    int     := EXTRACT(HOUR FROM now() AT TIME ZONE 'America/Sao_Paulo');
  v_awarded         jsonb   := '[]'::jsonb;
  v_qualifies       boolean := false;
  ach               RECORD;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN RETURN '[]'::jsonb; END IF;
  SELECT COALESCE(charlotte_level, 'Novice') INTO v_user_level
    FROM charlotte.users WHERE id = p_user_id;

  v_user_level := COALESCE(v_user_level, 'Novice');

  SELECT COALESCE(total_xp, 0), COALESCE(streak_days, 0)
    INTO v_total_xp, v_streak
    FROM charlotte.progress WHERE user_id = p_user_id;

  SELECT COUNT(*) INTO v_total_practices
    FROM charlotte.practices
    WHERE user_id = p_user_id
      AND practice_type NOT LIKE 'achievement_reward_%'
      AND practice_type NOT LIKE 'mission_reward_%';

  SELECT COUNT(*) INTO v_text_count
    FROM charlotte.practices WHERE user_id = p_user_id
      AND practice_type = 'text_message';

  SELECT COUNT(*) INTO v_audio_count
    FROM charlotte.practices WHERE user_id = p_user_id
      AND practice_type IN ('audio_message', 'live_voice', 'pronunciation');

  SELECT COUNT(*) INTO v_grammar_count
    FROM charlotte.practices WHERE user_id = p_user_id
      AND practice_type IN ('grammar', 'grammar_message');

  SELECT COUNT(*) INTO v_learn_count
    FROM charlotte.practices WHERE user_id = p_user_id
      AND practice_type = 'learn_exercise';

  SELECT COALESCE(SUM(xp_earned), 0) INTO v_today_xp
    FROM charlotte.practices WHERE user_id = p_user_id
      AND created_at >= current_date
      AND practice_type NOT LIKE 'achievement_reward_%'
      AND practice_type NOT LIKE 'mission_reward_%';

  SELECT COALESCE(jsonb_array_length(completed), 0) INTO v_trail_topics
    FROM charlotte.learn_progress
    WHERE user_id = p_user_id AND level = v_user_level;

  SELECT COUNT(*) INTO v_trail_v2 FROM (
    SELECT module_id, unit_id FROM public.learn_history_v2
    WHERE user_id = p_user_id AND level = v_user_level AND completed = true
    GROUP BY module_id, unit_id
    HAVING COUNT(DISTINCT activity_type) >= 4
  ) u;
  v_trail_topics := GREATEST(v_trail_topics, v_trail_v2);

  -- Primeiros passos (Pré-Novice): unidade concluída = Palavras concluída. Palavras só abre depois da aula
  -- (quando a unidade tem aula publicada) e, no bloco 1, já inclui a fala final; é a mesma regra da trilha.
  SELECT COUNT(DISTINCT unit_id) INTO v_prenovice_units
    FROM public.learn_history_v2
    WHERE user_id = p_user_id AND level = 'PreNovice' AND completed = true AND activity_type = 'grammar'
      AND unit_id IN ('PN01', 'PN02', 'PN03', 'PN04', 'PN05');

  SELECT COUNT(*) INTO v_referrals FROM public.referrals WHERE inviter_id = p_user_id;
  SELECT COUNT(*) INTO v_rally_wins FROM public.rallies WHERE winner_id = p_user_id;
  SELECT (avatar_url IS NOT NULL AND avatar_url <> '') INTO v_has_photo FROM charlotte.users WHERE id = p_user_id;
  v_has_photo := COALESCE(v_has_photo, false);

  FOR ach IN
    SELECT a.*
    FROM charlotte.achievements a
    WHERE (a.user_level = v_user_level
           OR a.requirement_type = 'trail_complete_xp')
      AND a.is_active = true
    ORDER BY a.sort_order, a.code
  LOOP
    -- Já tem esta conquista (mesmo id, ou a mesma conquista de outro nível, com o mesmo nome): pula.
    CONTINUE WHEN EXISTS (
      SELECT 1 FROM charlotte.user_achievements
      WHERE user_id = p_user_id::text
        AND (achievement_id = ach.id OR achievement_name = ach.name)
    );

    v_qualifies := CASE ach.requirement_type
      WHEN 'total_practices'   THEN v_total_practices >= ach.requirement_value
      WHEN 'text_messages'     THEN v_text_count       >= ach.requirement_value
      WHEN 'audio_messages'    THEN v_audio_count      >= ach.requirement_value
      WHEN 'grammar_exercises' THEN v_grammar_count    >= ach.requirement_value
      WHEN 'learn_exercises'   THEN v_learn_count      >= ach.requirement_value
      WHEN 'streak_days'       THEN v_streak           >= ach.requirement_value
      WHEN 'today_xp'          THEN v_today_xp         >= ach.requirement_value
      WHEN 'early_bird'        THEN v_current_hour < 8 AND v_today_xp > 0
      WHEN 'night_owl'         THEN v_current_hour >= 22 AND v_today_xp > 0
      WHEN 'trail_topics'      THEN v_trail_topics     >= ach.requirement_value
      WHEN 'referrals'         THEN v_referrals        >= ach.requirement_value
      WHEN 'rally_wins'        THEN v_rally_wins       >= ach.requirement_value
      WHEN 'has_photo'         THEN v_has_photo
      WHEN 'prenovice_units'   THEN v_prenovice_units  >= ach.requirement_value
      WHEN 'total_xp_earned'   THEN v_total_xp         >= ach.requirement_value
      WHEN 'trail_complete_xp' THEN v_total_xp >= ach.requirement_value AND (
        SELECT COUNT(*) FROM (
          SELECT module_id, unit_id FROM public.learn_history_v2
          WHERE user_id = p_user_id AND level = ach.user_level AND completed = true
          GROUP BY module_id, unit_id
          HAVING COUNT(DISTINCT activity_type) >= 4
        ) u
      ) >= COALESCE((ach.requirements->>'trail_units')::int, 2147483647)
    END;

    IF ach.requirement_type IN ('today_xp', 'early_bird', 'night_owl') THEN
      CONTINUE WHEN EXISTS (
        SELECT 1 FROM charlotte.user_achievements
        WHERE user_id = p_user_id::text
          AND achievement_id = ach.id
          AND earned_at >= current_date
      );
    END IF;

    IF v_qualifies THEN
      INSERT INTO charlotte.user_achievements (
        user_id, achievement_id, achievement_code, achievement_type,
        achievement_name, achievement_description,
        xp_bonus, rarity, badge_icon, badge_color, category
      ) VALUES (
        p_user_id::text, ach.id, ach.code, ach.code,
        ach.name, ach.description,
        ach.xp_reward, ach.rarity, ach.badge_icon, ach.badge_color, ach.category
      ) ON CONFLICT DO NOTHING;

      -- Bônus só quando a conquista foi de fato registrada (antes somava mesmo com o insert ignorado).
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      CONTINUE WHEN v_rows = 0;

      -- bonus sem progresso: conquista antes da primeira pratica (ex.: foto do perfil) cria o registro de XP

      INSERT INTO charlotte.progress (user_id, total_xp, updated_at) VALUES (p_user_id, 0, now()) ON CONFLICT (user_id) DO NOTHING;

      INSERT INTO charlotte.leaderboard_cache (user_id, user_level, total_xp, updated_at) VALUES (p_user_id, v_user_level, 0, now()) ON CONFLICT (user_id) DO NOTHING;

      UPDATE charlotte.progress
        SET total_xp = total_xp + ach.xp_reward, updated_at = now()
        WHERE user_id = p_user_id;
      UPDATE charlotte.leaderboard_cache
        SET total_xp = total_xp + ach.xp_reward, updated_at = now()
        WHERE user_id = p_user_id;

      v_awarded := v_awarded || jsonb_build_object(
        'name', ach.name, 'bonus', ach.xp_reward, 'code', ach.code
      );
    END IF;
  END LOOP;

  RETURN v_awarded;
END;
$function$;

insert into charlotte.achievements (code, name, description, xp_reward, requirement_type, requirement_value, user_level, category, badge_color, badge_icon, rarity, is_active, sort_order)
select v.code,
       case when l.lvl = 'Advanced' then v.name_en else v.name_pt end,
       case when l.lvl = 'Advanced' then v.desc_en else v.desc_pt end,
       v.xp, v.rtype, v.rval, l.lvl, 'learn', v.color, v.code, v.rarity, true, v.sort
from (values
  ('first_steps', 'Primeiros passos', 'First Steps', 'Concluiu os 5 primeiros tópicos dos Primeiros passos. Seu inglês começou!', 'You finished the first 5 First Steps topics. Your English has begun!', 50, 'prenovice_units', 5, '#FF4F8B', 'common', 5)
) as v(code, name_pt, name_en, desc_pt, desc_en, xp, rtype, rval, color, rarity, sort)
cross join (values ('Novice'), ('Inter'), ('Advanced')) as l(lvl)
where not exists (select 1 from charlotte.achievements a where a.code = v.code and a.user_level = l.lvl);
commit;
