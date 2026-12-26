-- Faturamento sem as vendas estornadas (pedido do Felipe, 26/12/2026): "no painel, somente o que é dinheiro
-- que vai entrar em caixa". O estorno é descontado no dia da venda (a linha REFUND guarda a data da compra),
-- então bruto, líquido, taxas e cobranças já saem sem a venda devolvida. Os estornos seguem à parte
-- (refunds, refunds_gross) só para acompanhamento.
CREATE OR REPLACE FUNCTION public.admin_overview_aggregates(p_now_ms bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with prm as (
    select (p_now_ms - 10800000) / 86400000 as today,
      'epoch'::timestamptz + ((((p_now_ms - 10800000) / 86400000 - 30) * 86400000 + 10800000) || ' milliseconds')::interval as practices_ts,
      (date_trunc('month', date '1970-01-01' + ((p_now_ms - 10800000) / 86400000)::int) - interval '5 months')::date - date '1970-01-01' as pnl_from_day,
      (date_trunc('month', date '1970-01-01' + ((p_now_ms - 10800000) / 86400000)::int))::date - date '1970-01-01' as month_from_day
  ),
  s as materialized (select * from public.admin_account_facts(p_now_ms, true)),
  team as materialized (select * from public.admin_team_ids()),
  p as materialized (
    select x.user_id::text as uid, (floor(extract(epoch from x.created_at) * 1000)::bigint - 10800000) / 86400000 as d
    from public.charlotte_practices x, prm
    where not (x.practice_type like '%reward%') and x.created_at >= prm.practices_ts
      and x.user_id is not null and not exists (select 1 from team t where t.id = x.user_id::text)
  ),
  pd as materialized (select distinct uid, d from p),
  days7 as (select prm.today - 6 + i as d from generate_series(0, 6) i, prm),
  -- Teste grátis iniciado: 1ª compra na loja (evento do app) ou 1ª compra do site com dias grátis.
  trial_start as (
    select uid, min(t) as t from (
      select coalesce(e.user_id::text, 'null') as uid, floor(extract(epoch from e.created_at) * 1000)::bigint as t
      from public.charlotte_analytics_events e
      where e.event_name = 'subscription_purchased'
      union all
      select k.user_id::text, floor(extract(epoch from k.created_at) * 1000)::bigint
      from public.asaas_checkouts k
      where k.sandbox = false and k.status = 'paid' and coalesce(k.trial_days, 0) > 0 and k.user_id is not null
    ) z
    where t is not null and not exists (select 1 from team tm where tm.id = z.uid)
    group by uid
  ),
  new_subs as (
    select c.first_ms from public.admin_first_charges(true) c
    where not exists (select 1 from team tm where tm.id = c.uid) and c.first_ms <= p_now_ms
  ),
  -- Receita por dia de Brasília desde o 1º dos 6 meses do resultado.
  rv as (
    select (at_ms - 10800000) / 86400000 as d, x.*
    from (
      select e.event_type, e.price_purchased > 0 as positive,
        coalesce(e.gross_brl, e.price_purchased, 0)::float8 as gross, coalesce(e.net_brl, 0)::float8 as net,
        case
          when e.purchased_at is not null then floor(extract(epoch from e.purchased_at) * 1000)::bigint
            + case when e.store = 'ASAAS' and floor(extract(epoch from e.purchased_at) * 1000)::bigint % 86400000 = 0 then 10800000 else 0 end
          else floor(extract(epoch from e.created_at) * 1000)::bigint
        end as at_ms
      from public.revenue_events e
      where e.app_user_id is not null and not exists (select 1 from team t where t.id = e.app_user_id)
    ) x
  ),
  rev_days as (
    select d,
      coalesce(sum(gross) filter (where c), 0) - coalesce(sum(abs(gross)) filter (where rf), 0) as gross,
      coalesce(sum(net) filter (where c), 0) - coalesce(sum(abs(net)) filter (where rf), 0) as net,
      coalesce(sum(greatest(0, gross - net)) filter (where c), 0) - coalesce(sum(greatest(0, abs(gross) - abs(net))) filter (where rf), 0) as fees,
      count(*) filter (where c) - count(*) filter (where rf) as charges,
      count(*) filter (where rf) as refunds,
      coalesce(sum(net) filter (where rf), 0) as refunds_net,
      coalesce(sum(abs(net)) filter (where rf), 0) as refunds_abs,
      coalesce(sum(abs(gross)) filter (where rf), 0) as refunds_gross
    from (select rv.*, (event_type is distinct from 'REFUND' and positive) is true as c, event_type = 'REFUND' as rf from rv) z, prm
    where d >= prm.pnl_from_day
    group by d
  ),
  prog as (
    select g.streak_days, g.last_practice_date from public.charlotte_progress g
    where g.user_id is not null and not exists (select 1 from team t where t.id = g.user_id::text)
  )
  select jsonb_build_object(
    'today', (select today from prm),
    'signups7', (select coalesce(jsonb_agg(jsonb_build_object('d', d, 'n', (select count(*) from s where s.created_day = days7.d))), '[]'::jsonb) from days7),
    'dau7', (select coalesce(jsonb_agg(jsonb_build_object('d', d, 'n', (select count(*) from pd where pd.d = days7.d))), '[]'::jsonb) from days7),
    'trials7', (select coalesce(jsonb_agg(jsonb_build_object('d', d, 'n', (select count(*) from trial_start where (trial_start.t - 10800000) / 86400000 = days7.d))), '[]'::jsonb) from days7),
    'newSubs7', (select coalesce(jsonb_agg(jsonb_build_object('d', d, 'n', (select count(*) from new_subs where (new_subs.first_ms - 10800000) / 86400000 = days7.d))), '[]'::jsonb) from days7),
    'revDays', (select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from rev_days r),
    'activeMonth', (select count(distinct uid) from pd, prm where d between prm.month_from_day and prm.today),
    'funnel', (select jsonb_build_object(
        'signups', count(*),
        'first', count(*) filter (where s.id in (select pd.uid from pd)),
        'trial', count(*) filter (where started_trial_ever),
        'paid', count(*) filter (where paid_ever))
      from s, prm where s.created_day >= prm.today - 29),
    'money', (select jsonb_build_object(
        'renewing', count(*) filter (where not taster and paid_kind and subscription_status = 'active'),
        'mrr', coalesce(sum(monthly_value) filter (where not taster and paid_kind and subscription_status = 'active'), 0),
        'trialsToCharge', count(*) filter (where not taster and kind in ('trial_store', 'trial_site') and subscription_status = 'active'),
        'trialMrr', coalesce(sum(monthly_value) filter (where not taster and kind in ('trial_store', 'trial_site') and subscription_status = 'active'), 0))
      from s),
    'charge7', (select coalesce(jsonb_agg(jsonb_build_object('d', d + 6,
        'site', (select count(*) from s where not taster and kind = 'trial_site' and subscription_status = 'active' and first_charge_day = days7.d + 6),
        'store', (select count(*) from s where not taster and kind = 'trial_store' and subscription_status = 'active' and first_charge_day = days7.d + 6))), '[]'::jsonb) from days7),
    'retention', (select coalesce(jsonb_agg(jsonb_build_object('x', x, 'eligible', eligible, 'retained', retained)), '[]'::jsonb) from (
        select x.x,
          count(*) filter (where prm.today >= s.created_day + x.x + 1) as eligible,
          count(*) filter (where prm.today >= s.created_day + x.x + 1 and (s.id, s.created_day + x.x) in (select pd.uid, pd.d from pd)) as retained
        from s cross join (values (1), (7)) as x(x) cross join prm
        where s.created_day >= prm.today - 13
        group by x.x) r),
    'activeStreaks', (select count(*) from prog, prm where coalesce(streak_days, 0) > 0 and last_practice_date >= date '1970-01-01' + (prm.today - 1)::int),
    'practicedToday', (select count(*) from prog, prm where coalesce(streak_days, 0) > 0 and last_practice_date = date '1970-01-01' + prm.today::int)
  )
$function$;

CREATE OR REPLACE FUNCTION public.admin_metrics_accounts(p_from_ms bigint, p_to_ms bigint, p_now_ms bigint, p_days integer, p_level text, p_plan text, p_taste_days integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with prm as (
    select (p_now_ms - 10800000) / 86400000 as today,
      p_from_ms - p_days::bigint * 86400000 as prev_from_ms, p_from_ms - 1 as prev_to_ms,
      (p_level is not null or p_plan is not null) as has_filter,
      'epoch'::timestamptz + (p_from_ms || ' milliseconds')::interval as from_ts,
      'epoch'::timestamptz + (p_to_ms || ' milliseconds')::interval as to_ts
  ),
  s as materialized (
    select f.*,
      f.paid_kind and f.subscription_status = 'active' as active_sub,
      coalesce(f.kind in ('trial_store', 'trial_site'), false) and f.subscription_status = 'active' as trial_active,
      (f.subscription_status in ('cancelled', 'expired') and f.paid_ever) is true as lost_access,
      (f.store_product or (f.site_product and (not f.has_ck or coalesce(f.ck_trial_days, 0) > 0))) as had_card_trial
    from public.admin_account_facts(p_now_ms, false, p_level) f
    where public.admin_plan_match(p_plan, f.taster, f.kind, f.annual)
  ),
  team as materialized (select * from public.admin_team_ids()),
  ch as materialized (select * from public.admin_first_charges(false)),
  -- Revenue_events do escopo (com filtro, só das contas filtradas).
  rv as (
    select e.event_type, e.store, e.price_purchased, e.gross_brl, e.net_brl,
      case when e.purchased_at is not null then floor(extract(epoch from e.purchased_at) * 1000)::bigint
        + case when e.store = 'ASAAS' and floor(extract(epoch from e.purchased_at) * 1000)::bigint % 86400000 = 0 then 10800000 else 0 end
      end as at_ms
    from public.revenue_events e, prm
    where ((prm.has_filter and e.app_user_id in (select s.id from s))
               or (not prm.has_filter and (e.app_user_id is null or e.app_user_id not in (select t.id from team t))))
  ),
  cash as (
    select
      coalesce(sum(coalesce(gross_brl, price_purchased, 0)::float8) filter (where c), 0)
        - coalesce(sum(abs(coalesce(gross_brl, price_purchased, 0))::float8) filter (where rf), 0) as gross,
      coalesce(sum(coalesce(net_brl, 0)::float8) filter (where c), 0)
        - coalesce(sum(abs(coalesce(net_brl, 0))::float8) filter (where rf), 0) as net,
      count(*) filter (where c) - count(*) filter (where rf) as charges,
      count(*) filter (where c and store is distinct from 'ASAAS') - count(*) filter (where rf and store is distinct from 'ASAAS') as store_charges,
      count(*) filter (where c and store = 'ASAAS') - count(*) filter (where rf and store = 'ASAAS') as site_charges,
      coalesce(sum(abs(coalesce(gross_brl, price_purchased, 0))::float8) filter (where rf), 0) as refunds_gross,
      coalesce(sum(coalesce(net_brl, 0)::float8) filter (where rf), 0) as refunds_brl,
      count(*) filter (where rf) as refunds
    from (
      select rv.*,
        (rv.event_type is distinct from 'REFUND' and rv.price_purchased > 0 and rv.at_ms between p_from_ms and p_to_ms) is true as c,
        (rv.event_type = 'REFUND' and rv.at_ms between p_from_ms and p_to_ms) is true as rf
      from rv
    ) x
  ),
  -- Checkouts do site criados no período (ckInRange), com a plataforma da conta e se já houve cobrança.
  ckr as materialized (
    select k.user_id::text as uid, k.status, coalesce(k.trial_days, 0) > 0 as has_trial,
      k.channel, k.affiliate_code, k.coupon_code,
      row_number() over (order by k.created_at, k.id) as ord,
      case when s.app_platform in ('ios', 'android') then s.app_platform else 'web' end as plat,
      (k.refunded_at is null and (k.paid_at is not null or (k.status = 'paid' and not (coalesce(k.trial_days, 0) > 0))
        or k.user_id::text in (select ch.uid from ch))) as charged
    from public.asaas_checkouts k
    cross join prm
    left join s on s.id = k.user_id::text
    where k.sandbox = false
      and floor(extract(epoch from k.created_at) * 1000)::bigint between p_from_ms and p_to_ms
      and ((prm.has_filter and s.id is not null)
        or (not prm.has_filter and (k.user_id is null or k.user_id::text not in (select t.id from team t))))
  ),
  ck_group as (
    select g.dim, g.key, min(g.ord) as ord,
      count(distinct g.uid) as checkouts,
      count(distinct g.uid) filter (where g.status = 'paid') as completed,
      count(distinct g.uid) filter (where g.charged) as paid
    from (
      select 'channel' as dim, coalesce(channel, 'sem canal') as key, uid, status, charged, ord from ckr
      union all select 'affiliate', affiliate_code, uid, status, charged, ord from ckr
      union all select 'coupon', coupon_code, uid, status, charged, ord from ckr
    ) g
    where coalesce(g.key, '') <> ''
    group by g.dim, g.key
  ),
  site_funnel as (
    select pl.plat,
      count(distinct ckr.uid) as checkouts,
      count(distinct ckr.uid) filter (where ckr.status = 'paid' and ckr.has_trial) as started,
      count(distinct ckr.uid) filter (where ckr.status = 'paid' and not ckr.has_trial) as direct,
      count(distinct ckr.uid) filter (where ckr.charged) as paid
    from (values (1, 'ios'), (2, 'android'), (3, 'web')) as pl(i, plat)
    left join ckr on ckr.plat = pl.plat
    group by pl.i, pl.plat
  ),
  -- Origem das contas: respostas de quem está no escopo.
  acq as materialized (
    select s.created_ms, s.started_trial_ever, s.paid_ever, a.source,
      floor(extract(epoch from a.created_at) * 1000)::bigint as answered_ms,
      row_number() over (order by a.user_id) as ord,
      case when a.source in ('influencer', 'meta_ads', 'store_search', 'friend', 'other') then a.source
           when a.source = 'skipped' or coalesce(a.source, '') = '' then 'skipped' else 'other' end as key
    from public.acquisition_answers a join s on s.id = a.user_id::text
  ),
  acq_since as (select min(answered_ms) as since from acq),
  acq_source as (
    select key, min(ord) as ord, count(*) as accounts,
      count(*) filter (where started_trial_ever) as trial, count(*) filter (where paid_ever) as paid
    from acq group by key
  ),
  -- Versão do app: quem abriu nos últimos 30 dias, por plataforma e versão.
  app_ver as (
    select app_platform, app_version, count(*) as n, min(ord) as ord
    from s where last_seen_ms >= p_now_ms - 30::bigint * 86400000
    group by app_platform, app_version
  ),
  mrr_week as (
    select wk, sum(monthly_value) as amount
    from (select ((first_charge_ms - 10800000) / 86400000) - (((first_charge_ms - 10800000) / 86400000 + 3) % 7) as wk, monthly_value
          from s where first_charge_ms is not null) w, prm
    where wk between (prm.today - ((prm.today + 3) % 7)) - 77 and prm.today - ((prm.today + 3) % 7)
    group by wk
  ),
  u as (
    select
      count(*) as total,
      count(*) filter (where active_sub and kind = 'paid_store') as paid_store,
      count(*) filter (where active_sub and kind = 'paid_site') as paid_site,
      count(*) filter (where trial_active and kind = 'trial_store') as trial_store,
      count(*) filter (where trial_active and kind = 'trial_site') as trial_site,
      count(*) filter (where kind = 'trial_legacy') as trial_legacy,
      count(*) filter (where subscription_status = 'cancelled' and kind is not null) as cancelled_with_access,
      count(*) filter (where subscription_status = 'cancelled' and kind is not null and paid_kind) as cancelled_paid,
      count(*) filter (where subscription_status = 'cancelled' and kind is not null and not paid_kind) as cancelled_trial,
      count(*) filter (where active_sub) as active_subs,
      count(*) filter (where active_sub and not annual) as monthly_subs,
      count(*) filter (where active_sub and annual) as yearly_subs,
      coalesce(sum(monthly_value) filter (where active_sub), 0) as mrr,
      coalesce(sum(monthly_value) filter (where trial_active), 0) as trial_mrr,
      count(*) filter (where had_card_trial and paid_ever) as converted,
      count(*) filter (where had_card_trial and not paid_ever and kind is null and subscription_status in ('cancelled', 'expired')) as ended_unpaid,
      count(*) filter (where pas) as paying_at_start,
      count(*) filter (where pas and lost_access and expires_ms between p_from_ms and p_to_ms) as churned_from_start,
      count(*) filter (where trial_active and first_charge_day between ((p_now_ms - 10800000) / 86400000) and ((p_now_ms - 10800000) / 86400000) + 6) as first_charges_7d,
      count(*) filter (where active_sub and first_charge_day between ((p_now_ms - 10800000) / 86400000) and ((p_now_ms - 10800000) / 86400000) + 6) as renewal_charges_7d,
      count(*) filter (where taster) as taste_total,
      count(*) filter (where taster and ((p_now_ms - 10800000) / 86400000) - created_day + 1 = 1) as taste_day1,
      count(*) filter (where taster and ((p_now_ms - 10800000) / 86400000) - created_day + 1 = p_taste_days) as taste_last_day,
      count(*) filter (where taster and ((p_now_ms - 10800000) / 86400000) - created_day + 1 <= p_taste_days) as taste_in_progress,
      count(*) filter (where taster and ((p_now_ms - 10800000) / 86400000) - created_day + 1 > p_taste_days) as taste_exhausted,
      count(*) filter (where created_ms between p_from_ms and p_to_ms) as signups,
      count(*) filter (where created_ms between p_from_ms and p_to_ms and placement_test_done is true) as placement_done,
      count(*) filter (where created_ms between p_from_ms and p_to_ms and paid_ever) as paid_in_cohort,
      count(*) filter (where created_ms between p_from_ms and p_to_ms and app_platform = 'ios') as signups_ios,
      count(*) filter (where created_ms between p_from_ms and p_to_ms and app_platform = 'android') as signups_android,
      count(*) filter (where created_ms between (p_from_ms - p_days::bigint * 86400000) and (p_from_ms - 1)) as prev_signups,
      count(*) filter (where first_charge_ms between p_from_ms and p_to_ms) as new_count,
      count(*) filter (where first_charge_ms between p_from_ms and p_to_ms and not annual) as new_monthly,
      count(*) filter (where first_charge_ms between p_from_ms and p_to_ms and annual) as new_yearly,
      coalesce(sum(monthly_value) filter (where first_charge_ms between p_from_ms and p_to_ms), 0) as new_mrr,
      count(*) filter (where lost_access and expires_ms between p_from_ms and p_to_ms) as churned_count,
      count(*) filter (where lost_access and expires_ms between p_from_ms and p_to_ms and not annual) as churned_monthly,
      count(*) filter (where lost_access and expires_ms between p_from_ms and p_to_ms and annual) as churned_yearly,
      coalesce(sum(monthly_value) filter (where lost_access and expires_ms between p_from_ms and p_to_ms), 0) as churned_mrr,
      (select since from acq_since) as acq_since
    from (
      select s.*,
        (s.first_charge_ms < p_from_ms and case when s.expires_ms is not null then s.expires_ms >= p_from_ms else s.subscription_status = 'active' end) is true as pas
      from s
    ) s2
  )
  select jsonb_build_object(
    'users', (select to_jsonb(u) from u),
    'acqBase', (select count(*) from s, acq_since where acq_since.since is not null and s.created_ms >= acq_since.since),
    'acqAnswered', (select count(*) from acq where coalesce(source, '') <> '' and source <> 'skipped'),
    'acqTotal', (select count(*) from acq),
    'bySource', (select coalesce(jsonb_agg(to_jsonb(a) order by a.ord), '[]'::jsonb) from acq_source a),
    'cash', (select to_jsonb(cash) from cash),
    'ckGroups', (select coalesce(jsonb_agg(to_jsonb(g) order by g.ord), '[]'::jsonb) from ck_group g),
    'siteFunnel', (select coalesce(jsonb_agg(jsonb_build_object('platform', plat, 'checkouts', checkouts, 'started', started, 'direct', direct, 'paid', paid)), '[]'::jsonb) from site_funnel),
    'appVersions', (select coalesce(jsonb_agg(to_jsonb(v) order by v.ord), '[]'::jsonb) from app_ver v),
    'mrrWeeks', (select coalesce(jsonb_agg(jsonb_build_object('wk', wk, 'amount', amount)), '[]'::jsonb) from mrr_week)
  )
$function$;
