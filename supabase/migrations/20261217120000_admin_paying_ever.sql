-- Card "Pagantes" do /admin: acumulado de quem já pagou (sem quem teve tudo reembolsado)
-- e quantos desses já perderam o acesso. 'paying' continua sendo só quem tem acesso pago hoje
-- (usado na receita, no ponto de equilíbrio e na soma dos grupos).
CREATE OR REPLACE FUNCTION public.admin_overview_users(p_now_ms bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with f as (
    select *, taster and greatest(created_day, 20753) >= (p_now_ms - 10800000) / 86400000 - 4 as taste_on
    from public.admin_account_facts(p_now_ms, true)
  )
  select jsonb_build_object(
    'total', count(*),
    'newToday', count(*) filter (where created_day = (p_now_ms - 10800000) / 86400000),
    'new30d', count(*) filter (where created_day >= (p_now_ms - 10800000) / 86400000 - 29),
    'taste', count(*) filter (where taste_on),
    'tasteEnded', count(*) filter (where taster and not taste_on),
    'trial', count(*) filter (where not taster and trial_kind),
    'trialCancelled', count(*) filter (where not taster and trial_kind and subscription_status = 'cancelled'),
    'trialStore', count(*) filter (where not taster and trial_kind and kind = 'trial_store'),
    'trialSite', count(*) filter (where not taster and trial_kind and kind = 'trial_site'),
    'trialLegacy', count(*) filter (where not taster and trial_kind and kind = 'trial_legacy'),
    'paying', count(*) filter (where not taster and paid_kind),
    'payingCancelled', count(*) filter (where not taster and paid_kind and subscription_status = 'cancelled'),
    'payingEver', count(*) filter (where paid_ever or (not taster and paid_kind)),
    'payingLost', count(*) filter (where paid_ever and not (not taster and paid_kind)),
    'noAccess', count(*) filter (where (taster and not taste_on) or (not taster and not trial_kind and not paid_kind))
  )
  from f
$function$;
