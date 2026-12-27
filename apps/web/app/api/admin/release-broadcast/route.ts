export const dynamic = 'force-dynamic';
// 105 envios sequenciais pelo Graph podem passar de 60s — evita timeout parcial.
export const maxDuration = 300;

/**
 * app/api/admin/release-broadcast/route.ts
 *
 * Disparo unico de aviso "nova versao disponivel" (release 1.1.0 / build 119).
 * Canais: push (Expo, quem tem token) + email (Resend, todos com email).
 * Copy em PT-BR unico para todos (decisao de produto 2026-09-14).
 *
 * POST body (JSON):
 *   { "dryRun": true }              -> so conta a audiencia, nao envia
 *   { "channels": ["push","email"] } -> quais canais (default ambos)
 *   { "force": true }               -> ignora a guarda de "ja enviado nas ultimas 24h"
 *   { "before": "2026-10-09" }      -> só quem se cadastrou antes dessa data (ex.: quem usava o app como Charlotte)
 * Contas da equipe e de teste (@hubacademybr.com, @queizy.com, felipe.xavier1987+...) ficam sempre de fora.
 *
 * Auth: header x-admin-secret ou ?secret= igual a ADMIN_SECRET.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAdmin, can } from '@/lib/admin-auth';
import { isInternalCron } from '@/lib/internal-auth';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { readAll } from '@/lib/db-batch';
import { postExpoBatch, safeToResend } from '@/lib/expo-push-request';
import { randomUUID } from 'crypto';
// Email do projeto vai por Microsoft Graph (Office 365), o MESMO caminho do
// reset de senha / signup / welcome. Template no padrao usual do projeto.
import { sendEmail as graphSendEmail } from '@/lib/microsoft-graph-email-service';
import { releaseUpdateTemplate, familyGrowsTemplate, appUpdateTemplate, winbackTemplate, blackFridayTeaserTemplate, blackFridayOfferTemplate, blackFridaySatTemplate, blackFridayLastTemplate, blackFridayMidnightTemplate, cyberMondayTemplate, cyberMondayMidnightTemplate, newYearTemplate } from '@/lib/email-templates';
import { WINBACK_ANSWERS, winbackAnswerUrl } from '@/lib/winback';
import { unsubscribeUrl } from '@/lib/unsubscribe';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

// Campanhas: { campaign: 'release' } (padrão, "A Charlotte agora é Queizy") ou { campaign: 'family' }
// ("A Família Queizy está crescendo": chegada do Igorfina e do Manual do F#did@) ou { campaign: 'update' }
// ("Atualize o Queizy": só quem está numa versão de loja antiga). Cada uma tem o
// próprio tipo de log, então a guarda de 24h de uma não bloqueia a outra.
type NyOpts = { name?: string | null; unsubscribeUrl?: string; userId?: string | null };
const CAMPAIGNS = {
  release: {
    logType: 'release_update',
    pushTitle: 'Agora somos Queizy',
    pushBody: 'O app ganhou nome e cara nova. A Charlotte continua sua tutora. Atualize pela App Store ou Google Play.',
    template: releaseUpdateTemplate,
  },
  family: {
    logType: 'family_grows',
    pushTitle: 'A Família Queizy cresceu',
    pushBody: 'O Igorfina chegou com uma trilha só dele, cheia de imitações. Vem conhecer o Manual do F#did@!',
    template: familyGrowsTemplate,
  },
  // Só quem já abriu o app e está numa versão de loja anterior à mais recente (LATEST_STORE_VERSION).
  // Exige { platform: 'ios' | 'android' }: cada loja aprova num tempo, então o aviso sai por plataforma,
  // com texto e link da loja certa (UPDATE_PUSH) e trava de 24 h própria (app_update_ios / app_update_android).
  update: {
    logType: 'app_update',
    pushTitle: 'Atualize o Queizy',
    pushBody: 'Saiu versão nova na App Store e na Google Play, com correções e melhorias. Atualize pela loja para tudo funcionar direitinho.',
    template: appUpdateTemplate,
  },
  // Campanha de volta (28/10): degustação cadastrada de 20 a 27/10 que não abriu o app depois do dia do cadastro.
  // E-mail com "O que te fez parar?" de 1 toque (5 min de ligação de presente, /api/winback).
  winback: {
    logType: 'winback',
    pushTitle: 'Seu tópico grátis de hoje chegou',
    pushBody: 'Agora são 5 dias com 1 tópico novo grátis por dia. O de hoje já está liberado na sua trilha.',
    template: winbackTemplate,
  },
  // Black Friday do Anual (27 a 29/11/2026, cupom BLACK40): só quem não assina hoje (ver isBlackFriday abaixo).
  // O push só abre o app e aponta para o e-mail: o link de compra pelo site vai só no e-mail.
  bf_teaser: {
    logType: 'bf_teaser',
    pushTitle: 'Sexta tem Black Friday no Queizy',
    pushBody: 'De sexta a domingo, o Plano Anual sai com 40% de desconto. Na sexta a gente te avisa!',
    template: blackFridayTeaserTemplate,
  },
  bf_offer: {
    logType: 'bf_offer',
    pushTitle: 'Começou a Black Friday do Queizy',
    pushBody: 'Plano Anual com 40% de desconto: R$ 119,99 no primeiro ano. O link está no seu e-mail. Só até domingo.',
    template: blackFridayOfferTemplate,
  },
  bf_sat: {
    logType: 'bf_sat',
    pushTitle: 'Ainda dá tempo',
    pushBody: 'A Black Friday do Queizy vai até domingo: Anual com 40% de desconto, R$ 119,99 no primeiro ano. O link está no seu e-mail.',
    template: blackFridaySatTemplate,
  },
  bf_last: {
    logType: 'bf_last',
    pushTitle: 'Último dia de Black Friday',
    pushBody: 'Hoje é a última chance do Anual com 40% de desconto: R$ 119,99 no primeiro ano. O link está no seu e-mail.',
    template: blackFridayLastTemplate,
  },
  // Sábado à noite, só push.
  bf_sat_night: {
    logType: 'bf_sat_night',
    pushTitle: 'Amanhã é o último dia',
    pushBody: 'A Black Friday do Queizy acaba amanhã, domingo. Anual com 40% de desconto: o link está no seu e-mail.',
    template: blackFridaySatTemplate,
  },
  // Domingo à noite, só push.
  bf_hours: {
    logType: 'bf_hours',
    pushTitle: 'Faltam poucas horas',
    pushBody: 'A Black Friday do Queizy acaba hoje às 23h59. Anual com 40% de desconto: o link está no seu e-mail.',
    template: blackFridayLastTemplate,
  },
  // Domingo 22h, último aviso (push + e-mail): o cupom expira à meia-noite de Brasília.
  bf_midnight: {
    logType: 'bf_midnight',
    pushTitle: 'Acaba à meia-noite',
    pushBody: 'Último aviso: o BLACK40 vale só até 23h59 de hoje. Anual com 40% de desconto: o link está no seu e-mail.',
    template: blackFridayMidnightTemplate,
  },
  // Cyber Monday (30/11): Black Friday estendida por um dia, BLACK40 até 23h59 de segunda.
  // Meio-dia e 22h com push + e-mail; 19h só push.
  cm_noon: {
    logType: 'cm_noon',
    pushTitle: 'Cyber Monday no Queizy',
    pushBody: 'Estendemos a Black Friday só hoje: Anual com 40% de desconto, R$ 119,99 no primeiro ano. O link está no seu e-mail.',
    template: cyberMondayTemplate,
  },
  cm_evening: {
    logType: 'cm_evening',
    pushTitle: 'Última chance de novembro',
    pushBody: 'A Cyber Monday do Queizy vai até 23h59 de hoje. Anual com 40% de desconto: o link está no seu e-mail.',
    template: cyberMondayTemplate,
  },
  cm_midnight: {
    logType: 'cm_midnight',
    pushTitle: 'Acaba à meia-noite',
    pushBody: 'Último aviso: o BLACK40 vale só até 23h59 de hoje. Depois, o Anual volta para R$ 199,99. O link está no seu e-mail.',
    template: cyberMondayMidnightTemplate,
  },
  // "Ano novo, vida nova" (26/12/2026 a 04/01/2027): Anual com o cupom ANONOVO30 (30% no 1º ano, cobrado na hora,
  // sem teste grátis, até 04/01 às 23h59), só no e-mail; mesmo público da Black Friday.
  // Sai sozinho pelo cron /api/cron/campaigns (tabela campaign_sends), só depois da aprovação no /admin.
  // O toque no push abre a oferta no app (tipos ny_*); o link do site vai só no e-mail.
  ny_teaser: {
    logType: 'ny_teaser',
    pushTitle: 'Qual é a sua meta de 2027?',
    pushBody: 'Se o inglês está na lista de novo, ele cabe em poucos minutos por dia. Toque e escolha seu plano.',
    template: (o: NyOpts) => newYearTemplate('ny_teaser', o),
  },
  ny_open: {
    logType: 'ny_open',
    pushTitle: 'Ano novo, vida nova',
    pushBody: 'Comece 2027 falando inglês com a Família Queizy: poucos minutos por dia. Toque e escolha seu plano.',
    template: (o: NyOpts) => newYearTemplate('ny_open', o),
  },
  // 28/12 e 30/12 (Felipe, 27/12): só e-mail. Os textos de push ficam só por consistência do tipo; o envio não usa.
  ny_habit: {
    logType: 'ny_habit',
    pushTitle: 'Poucos minutos, todo dia',
    pushBody: 'É assim que a meta do inglês fica de pé em 2027. Toque e comece.',
    template: (o: NyOpts) => newYearTemplate('ny_habit', o),
  },
  ny_ready: {
    logType: 'ny_ready',
    pushTitle: 'Dá tempo de começar 2027 estudando',
    pushBody: 'Assine hoje e chegue na virada com a trilha já começada. Toque e comece.',
    template: (o: NyOpts) => newYearTemplate('ny_ready', o),
  },
  ny_remind: {
    logType: 'ny_remind',
    pushTitle: 'Sua meta de 2027 começa agora',
    pushBody: 'Faltam poucos dias para 2027. A Charlotte e o Igorfina te esperam para treinar inglês. Toque e comece.',
    template: (o: NyOpts) => newYearTemplate('ny_remind', o),
  },
  ny_lastday: {
    logType: 'ny_lastday',
    pushTitle: 'Último do ano',
    pushBody: 'Amanhã todo mundo escreve a lista de metas. Você pode começar a sua já no primeiro dia. Toque e assine.',
    template: (o: NyOpts) => newYearTemplate('ny_lastday', o),
  },
  ny_newyear: {
    logType: 'ny_newyear',
    pushTitle: 'Feliz 2027! Ano novo, vida nova',
    pushBody: 'Hoje é o melhor dia para começar a meta do inglês: poucos minutos por dia. Toque e escolha seu plano.',
    template: (o: NyOpts) => newYearTemplate('ny_newyear', o),
  },
  ny_monday: {
    logType: 'ny_monday',
    pushTitle: 'Primeira segunda do ano',
    pushBody: 'É nesta semana que a meta vira rotina. Separe poucos minutos hoje e comece. Toque e escolha seu plano.',
    template: (o: NyOpts) => newYearTemplate('ny_monday', o),
  },
} as const;
const NEW_YEAR_CAMPAIGNS = ['ny_teaser', 'ny_open', 'ny_habit', 'ny_remind', 'ny_ready', 'ny_lastday', 'ny_newyear', 'ny_monday'];
// UTM de cada envio (o e-mail leva a do botão, em lib/email-tracking; o push leva no dado do toque).
const NY_UTM: Record<string, string> = {
  ny_teaser: 'anonovo_teaser', ny_open: 'anonovo_abertura', ny_remind: 'anonovo_lembrete',
  ny_habit: 'anonovo_habito', ny_ready: 'anonovo_da_tempo',
  ny_lastday: 'anonovo_ultimo_do_ano', ny_newyear: 'anonovo_ano_novo', ny_monday: 'anonovo_primeira_segunda',
};
const BLACK_FRIDAY_CAMPAIGNS = ['bf_teaser', 'bf_offer', 'bf_sat', 'bf_sat_night', 'bf_last', 'bf_hours', 'bf_midnight', 'cm_noon', 'cm_evening', 'cm_midnight'];
// Janela da campanha de volta (dias do calendário de Brasília: 20/10 a 27/10).
const WINBACK_FROM = '2026-10-20T03:00:00Z';
const WINBACK_TO   = '2026-10-28T03:00:00Z';
const brtDate = (iso: string) => new Date(new Date(iso).getTime() - 3 * 3600_000).toISOString().slice(0, 10);
const UPDATE_PUSH = {
  ios:     { title: 'Atualize o Queizy', body: 'Saiu versão nova na App Store, com novidades e melhorias. Atualize para tudo funcionar direitinho.' },
  android: { title: 'Atualize o Queizy', body: 'Saiu versão nova na Google Play, com novidades e melhorias. Atualize para tudo funcionar direitinho.' },
} as const;
type Platform = keyof typeof UPDATE_PUSH;
// "2.0.10" > "2.0.9": compara número a número.
const olderThan = (v: string, latest: string) => {
  const a = v.split('.').map(Number), b = latest.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d) return d < 0; }
  return false;
};
type CampaignId = keyof typeof CAMPAIGNS;

// Login próprio (Bearer) com papel que acessa 'notifications', ou a senha mestra antiga.
async function checkAuth(req: NextRequest) {
  // Agendador de campanhas (cron): chamada servidor a servidor. O envio real segue exigindo confirm:true.
  if (isInternalCron(req)) return true;
  const admin = await getAdmin(req);
  return !!admin && can(admin.role, 'notifications');
}

interface Row {
  id: string;
  name: string | null;
  email: string | null;
  expo_push_token: string | null;
  marketing_opt_out: boolean | null;
  email_bounced: boolean | null;
  app_version: string | null;
  app_platform: string | null;
}

export async function POST(req: NextRequest) {
  const startedAt = Date.now();
  if (!(await checkAuth(req))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: any = {};
  try { body = await req.json(); } catch {}
  const dryRun: boolean = body?.dryRun === true;
  // retryFailedPush: reenvia o push só para quem ficou sem ele porque o pedido ao serviço de push falhou
  // (request_failed) e ainda não tem registro 'sent' deste tipo nas últimas 24 h. Só push, sem e-mail.
  const retryFailedPush: boolean = body?.retryFailedPush === true;
  const force: boolean = body?.force === true || retryFailedPush;
  const channels: string[] = Array.isArray(body?.channels) && body.channels.length
    ? body.channels
    : ['push', 'email'];
  const campaignId: CampaignId = ['family', 'update', 'winback', ...BLACK_FRIDAY_CAMPAIGNS, ...NEW_YEAR_CAMPAIGNS].includes(body?.campaign) ? body.campaign : 'release';
  const isBlackFriday = BLACK_FRIDAY_CAMPAIGNS.includes(campaignId);
  const isNewYear = NEW_YEAR_CAMPAIGNS.includes(campaignId);
  if (retryFailedPush || campaignId === 'bf_hours' || campaignId === 'bf_sat_night' || campaignId === 'cm_evening' || campaignId === 'ny_remind') channels.splice(0, channels.length, 'push'); // lembretes da noite: só push
  const campaign = CAMPAIGNS[campaignId];
  const platform: Platform | null = body?.platform === 'ios' || body?.platform === 'android' ? body.platform : null;
  if (campaignId === 'update' && !platform) {
    return NextResponse.json({ error: "Campanha 'update' exige { platform: 'ios' | 'android' }." }, { status: 400 });
  }
  const LOG_TYPE = campaignId === 'update' ? `${campaign.logType}_${platform}` : campaign.logType;
  const PUSH_TITLE = campaignId === 'update' ? UPDATE_PUSH[platform!].title : campaign.pushTitle;
  const PUSH_BODY = campaignId === 'update' ? UPDATE_PUSH[platform!].body : campaign.pushBody;
  const renderTemplate = (o: { name?: string | null; unsubscribeUrl?: string; answerUrls?: { label: string; url: string }[]; userId?: string | null }) =>
    (campaign.template as (x: typeof o & { platform?: Platform | null }) => { subject: string; html: string })({ ...o, platform });

  // ── Diagnostico de email (nao envia em massa) ──────────────────────────────
  // { diag:true }            -> so reporta se a chave/remetente estao configurados
  // { diag:true, to:"x@y" }  -> tenta 1 envio e devolve o erro cru do provedor
  if (body?.diag === true) {
    const provider = 'microsoft-graph';
    const hasCreds = !!(process.env.AZURE_TENANT_ID && process.env.AZURE_CLIENT_ID && process.env.AZURE_CLIENT_SECRET);
    let test: unknown = 'nenhum (passe { to } para testar 1 envio)';
    if (body?.to) {
      // Usa o id real do usuario (se existir) pra o link de descadastro funcionar de verdade.
      const supabase = getSupabaseAdmin();
      const res = await supabase
        .from('charlotte_users').select('id, name').eq('email', body.to).maybeSingle();
      const u = res.data as { id: string; name: string | null } | null;
      const tpl = renderTemplate({
        name: u?.name ?? 'Teste', userId: u?.id ?? null,
        unsubscribeUrl: u?.id ? unsubscribeUrl(u.id) : undefined,
        answerUrls: u?.id ? WINBACK_ANSWERS.map(o => ({ label: o.label, url: winbackAnswerUrl(u.id, o.id) })) : undefined,
      });
      const ok = await graphSendEmail({ to: body.to, subject: tpl.subject, html: tpl.html });
      test = { ok, unsubUserId: u?.id ?? null };
    }
    return NextResponse.json({ diag: true, campaign: campaignId, provider, hasCreds, test });
  }

  // ── Teste para uma pessoa só: { test:true, userId } ─────────────────────────
  // Manda o push e o e-mail desta campanha só para essa conta (o Felipe, antes de cada envio), com os mesmos
  // textos e links. Não grava em notification_logs: a trava de 24 h e o "já recebeu" da campanha não mudam.
  if (body?.test === true) {
    if (typeof body?.userId !== 'string') return NextResponse.json({ error: 'test exige userId' }, { status: 400 });
    const { data: tu } = await getSupabaseAdmin().from('charlotte_users')
      .select('id, name, email, expo_push_token').eq('id', body.userId).maybeSingle();
    const t = tu as { id: string; name: string | null; email: string | null; expo_push_token: string | null } | null;
    if (!t) return NextResponse.json({ error: 'conta de teste não encontrada' }, { status: 404 });
    const out: Record<string, unknown> = { test: true, campaign: campaignId, channels };
    if (channels.includes('push')) {
      if (!t.expo_push_token?.startsWith('ExponentPushToken[')) out.push = { ok: false, error: 'conta sem push ativo' };
      else {
        try {
          const resp = await fetch(EXPO_PUSH_URL, {
            method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify([{ to: t.expo_push_token, title: `[Teste] ${PUSH_TITLE}`, body: PUSH_BODY, sound: 'default', priority: 'high', channelId: 'charlotte',
              data: { type: LOG_TYPE, ...(isNewYear ? { campaign: NY_UTM[campaignId] } : {}) } }]),
          });
          const j = await resp.json().catch(() => null) as { data?: { status?: string; details?: { error?: string } }[] } | null;
          const tk = j?.data?.[0];
          out.push = { ok: tk?.status === 'ok', ...(tk?.status === 'ok' ? {} : { error: tk?.details?.error ?? `HTTP ${resp.status}` }) };
        } catch (e) { out.push = { ok: false, error: e instanceof Error ? e.message : String(e) }; }
      }
    }
    if (channels.includes('email')) {
      if (!t.email) out.email = { ok: false, error: 'conta sem e-mail' };
      else {
        const tpl = renderTemplate({ name: t.name, userId: t.id, unsubscribeUrl: unsubscribeUrl(t.id) });
        const ok = await graphSendEmail({ to: t.email, subject: `[Teste] ${tpl.subject}`, html: tpl.html });
        out.email = { ok, subject: tpl.subject };
      }
    }
    return NextResponse.json(out);
  }

  // ── TRAVA DURA: qualquer ENVIO real exige { confirm:true } explicito. ───────
  // dryRun continua liberado (so conta) e diag ja retornou acima. Isso impede
  // que body malformado / chamada acidental / deploy antigo dispare broadcast.
  if (!dryRun && body?.confirm !== true) {
    return NextResponse.json({
      skipped: true,
      reason: 'Bloqueado: envio exige { confirm: true } explicito. NADA foi enviado.',
    });
  }

  const supabase = getSupabaseAdmin();

  // Versão mais nova da loja daquela plataforma: a mesma tabela que liga o card "Tem versão nova" no app.
  let latest: string | null = null;
  if (campaignId === 'update') {
    const { data: rel } = await supabase.from('app_release').select('latest_version').eq('platform', platform!).maybeSingle();
    latest = (rel as { latest_version: string | null } | null)?.latest_version ?? null;
    if (!latest) return NextResponse.json({ error: `app_release sem latest_version para ${platform}.` }, { status: 500 });
  }

  // ── Guarda de idempotencia: nao reenviar se ja houve release_update < 24h ──
  if (!force && !dryRun) {
    const ago24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const { count } = await supabase
      .from('notification_logs')
      .select('id', { count: 'exact', head: true })
      .eq('notification_type', LOG_TYPE)
      .gte('created_at', ago24h);
    if ((count ?? 0) > 0) {
      return NextResponse.json({
        skipped: true,
        reason: `Ja houve um disparo '${LOG_TYPE}' nas ultimas 24h (${count}). Use force:true para reenviar.`,
      });
    }
  }

  // ── Audiencia ──────────────────────────────────────────────────────────────
  // Todos os alunos, em páginas: a leitura para em 1.000 linhas, e a campanha saía só para os primeiros 1.000.
  let data: unknown[];
  try {
    data = await readAll('alunos da campanha', () => supabase
      .from('charlotte_users')
      .select('id, name, email, expo_push_token, marketing_opt_out, email_bounced, app_version, app_platform, created_at, subscription_status, subscription_expires_at, is_institutional')
      .order('id'));
  } catch (e) {
    return NextResponse.json({ error: `Falha ao buscar usuários: ${e instanceof Error ? e.message : String(e)}` }, { status: 500 });
  }
  const before = typeof body?.before === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.before) ? body.before : null;
  const isTeam = (e: string | null) => !!e && (/@(hubacademybr\.com|queizy\.com)$/i.test(e) || /^felipe\.xavier1987\+/i.test(e));
  // Campanha de volta: quem abriu o app em algum dia depois do dia do cadastro fica de fora.
  let returned = new Set<string>();
  if (campaignId === 'winback') {
    // Ordem por id (única): com ordem só por created_at as páginas podiam pular ou repetir aberturas.
    let ev: { user_id: string; created_at: string }[];
    try {
      ev = await readAll('aberturas do app', () => supabase.from('charlotte_analytics_events')
        .select('id, user_id, created_at').eq('event_name', 'app_open').gte('created_at', '2026-10-21T03:00:00Z')
        .order('id'));
    } catch (e) {
      return NextResponse.json({ error: `Falha ao ler aberturas: ${e instanceof Error ? e.message : String(e)}` }, { status: 500 });
    }
    for (const e of ev) returned.add(`${e.user_id}|${brtDate(e.created_at)}`);
  }
  const cameBack = (r: { id: string; created_at: string }) => {
    const d0 = brtDate(r.created_at);
    for (const k of returned) { const [uid, d] = k.split('|'); if (uid === r.id && d > d0) return true; }
    return false;
  };
  // Black Friday: quem já comprou com o BLACK40 fica de fora, mesmo que o acesso tenha mudado depois.
  const bfBuyers = new Set<string>();
  if (isBlackFriday) {
    try {
      const paid = await readAll('compras com BLACK40', () => supabase.from('asaas_checkouts')
        .select('id, user_id').eq('coupon_code', 'BLACK40').eq('status', 'paid').eq('sandbox', false).order('id'));
      for (const k of paid as { user_id: string | null }[]) if (k.user_id) bfBuyers.add(String(k.user_id));
    } catch (e) {
      return NextResponse.json({ error: `Falha ao ler compras com BLACK40: ${e instanceof Error ? e.message : String(e)}` }, { status: 500 });
    }
  }
  // Black Friday: só quem não tem acesso pago hoje (degustação, teste que acabou, expirado, cancelado sem acesso).
  const hasAccess = (r: { subscription_status: string | null; subscription_expires_at: string | null }) =>
    ['active', 'trial', 'cancelled'].includes(r.subscription_status ?? '') && !!r.subscription_expires_at && new Date(r.subscription_expires_at).getTime() > Date.now();
  const rows = ((data ?? []) as (Row & { created_at: string; subscription_status: string | null; subscription_expires_at: string | null; is_institutional: boolean | null })[])
    .filter(r => !isTeam(r.email))
    .filter(r => !before || r.created_at < before)
    .filter(r => campaignId !== 'update' || (r.app_platform === platform && !!r.app_version && olderThan(r.app_version, latest!)))
    .filter(r => campaignId !== 'winback' || (
      (!r.subscription_status || r.subscription_status === 'none') && !r.is_institutional
      && r.created_at >= WINBACK_FROM && r.created_at < WINBACK_TO && !cameBack(r)))
    .filter(r => !isBlackFriday || (!r.is_institutional && !hasAccess(r) && !bfBuyers.has(r.id)))
    // Ano novo: o mesmo público da Black Friday (sem institucional e sem quem tem acesso pago hoje).
    .filter(r => !isNewYear || (!r.is_institutional && !hasAccess(r)));

  let pushRows = rows.filter(r => r.expo_push_token?.startsWith('ExponentPushToken['));
  if (retryFailedPush) {
    const ago24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    let failed: Set<string>;
    let gotIt: Set<string>;
    try {
      const logs = await readAll<{ user_id: string; status: string; error_message: string | null }>('registros do push', () => supabase.from('notification_logs')
        .select('user_id, status, error_message').eq('notification_type', LOG_TYPE).gte('created_at', ago24h).order('id'));
      gotIt = new Set(logs.filter(l => l.status === 'sent').map(l => String(l.user_id)));
      const candidates = new Set(logs.filter(l => l.status === 'failed' && l.error_message === 'request_failed').map(l => String(l.user_id)));
      // Só quem está na audiência desta chamada (ex.: filtro before) e ainda não recebeu.
      const eligible = pushRows.map(r => String(r.id)).filter(id => candidates.has(id) && !gotIt.has(id));
      if (dryRun) {
        failed = new Set(eligible);
      } else {
        // Reserva atômica, em lotes de 400 ids (cada retorno fica bem abaixo do limite de 1.000 linhas):
        // marca as falhas como "em reenvio" e só manda para quem ESTA chamada marcou. Uma chamada simultânea
        // não acha mais nada para reservar (o UPDATE reavalia a condição por linha).
        failed = new Set<string>();
        for (let i = 0; i < eligible.length; i += 400) {
          const { data: claimed, error: claimErr } = await supabase.from('notification_logs')
            .update({ error_message: 'request_failed_retried' } as never)
            .eq('notification_type', LOG_TYPE).eq('status', 'failed').eq('error_message', 'request_failed').gte('created_at', ago24h)
            .in('user_id', eligible.slice(i, i + 400))
            .select('user_id');
          // Falhou um lote depois de outros reservados: manda para os já reservados (os demais seguem
          // como request_failed e entram numa próxima chamada); sem nenhum reservado, devolve o erro.
          if (claimErr) { if (!failed.size) throw new Error(claimErr.message); console.warn('retryFailedPush claim warn:', claimErr.message); break; }
          for (const l of (claimed ?? []) as { user_id: string }[]) failed.add(String(l.user_id));
        }
      }
    } catch (e) {
      return NextResponse.json({ error: `Falha ao ler os registros: ${e instanceof Error ? e.message : String(e)}` }, { status: 500 });
    }
    pushRows = pushRows.filter(r => failed.has(String(r.id)) && !gotIt.has(String(r.id)));
  }
  // Marketing: exclui descadastrados (LGPD) e emails que ja deram bounce. Push nao e afetado.
  // { part: 1 | 2 }: só a metade 1 ou 2 dos e-mails (ordem por id). Hoje é opcional: o envio para sozinho antes dos 5 min
  // e a próxima chamada continua de onde parou (ver EMAIL_LOG_TYPE).
  const part = body?.part === 1 || body?.part === 2 ? body.part : null;
  // Cada e-mail enviado fica em notification_logs (tipo `${LOG_TYPE}_email`). Quem já recebeu esta campanha
  // nos últimos 7 dias é pulado: rodar de novo depois de um timeout continua de onde parou, sem mandar em dobro.
  const EMAIL_LOG_TYPE = `${LOG_TYPE}_email`;
  const emailVersionKey = campaignId === 'update' ? latest! : 'campaign';
  let alreadyEmailed = new Set<string>();
  if (channels.includes('email')) {
    try {
      const logged = await readAll<{ id: string; user_id: string }>('e-mails já enviados', () => supabase
        .from('notification_logs').select('id, user_id')
        .eq('notification_type', EMAIL_LOG_TYPE)
        // Aviso de versão: só conta quem recebeu o aviso DESTA versão (o de uma versão anterior não bloqueia o próximo).
        .eq('metadata->>version', emailVersionKey)
        .gte('created_at', new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString())
        .order('id'));
      alreadyEmailed = new Set(logged.map(l => l.user_id));
    } catch (e) {
      return NextResponse.json({ error: `Falha ao ler e-mails já enviados: ${e instanceof Error ? e.message : String(e)}` }, { status: 500 });
    }
  }
  // As metades saem da audiência inteira; só depois tira quem já recebeu (senão a parte 2 pularia gente).
  const allEmailRows = rows.filter(r => !!r.email && !r.marketing_opt_out && !r.email_bounced).sort((x, y) => x.id.localeCompare(y.id));
  const half = Math.ceil(allEmailRows.length / 2);
  const partRows = part === 1 ? allEmailRows.slice(0, half) : part === 2 ? allEmailRows.slice(half) : allEmailRows;
  const emailRows = partRows.filter(r => !alreadyEmailed.has(r.id));
  const emailAlreadySent = partRows.length - emailRows.length;
  const emailOptedOut = rows.filter(r => !!r.email && r.marketing_opt_out).length;
  const emailBounced = rows.filter(r => !!r.email && r.email_bounced).length;

  if (dryRun) {
    return NextResponse.json({
      dryRun: true,
      campaign: campaignId,
      ...(campaignId === 'update' ? { platform, latest } : {}),
      totalUsers: rows.length,
      ...(campaignId === 'update' ? { byVersion: rows.reduce<Record<string, number>>((a, r) => { a[r.app_version!] = (a[r.app_version!] ?? 0) + 1; return a; }, {}) } : {}),
      wouldPush: channels.includes('push') ? pushRows.length : 0,
      wouldEmail: channels.includes('email') ? emailRows.length : 0,
      emailOptedOut,
      emailBounced,
      emailAlreadySent,
    });
  }

  const result: Record<string, unknown> = { campaign: campaignId, channels };

  // ── PUSH (Expo) ──────────────────────────────────────────────────────────
  if (channels.includes('push')) {
    let sent = 0, errors = 0;
    // Lotes de 25, 4 em paralelo: com 100 por pedido o serviço de push respondia 503 depois de ~9,5 s, sem os
    // comprovantes, embora entregasse (19 a 21/12). Em paralelo para a campanha inteira caber no tempo da função.
    const BATCH = 25;
    // Um ticket por aluno: o id vai para o registro (metadata.ticket_id + push_token) e a conferência de
    // recibos de hora em hora (checkExpoReceipts, no scheduler) marca entregue ou erro e apaga token morto.
    // Antes a campanha só contava os tickets: a entrega real nunca era conferida.
    const tickets: { row: Row; ticket?: { status?: string; id?: string; message?: string; details?: { error?: string } }; failCode?: string }[] = [];
    const dead: Row[] = [];
    const errorCodes: Record<string, number> = {};
    const sendBatch = async (batch: Row[]) => {
      const messages = batch.map(r => ({
        to: r.expo_push_token!, title: PUSH_TITLE, body: PUSH_BODY,
        sound: 'default' as const, priority: 'high' as const, channelId: 'charlotte',
        data: { type: LOG_TYPE, ...(isNewYear ? { campaign: NY_UTM[campaignId] } : {}) },
      }));
      try {
        // Nova tentativa só quando o serviço de push com certeza não recebeu o lote (429 ou conexão que nem
        // abriu). Erro 5xx ("upstream connect error", 503) chega aos alunos mesmo assim: repetir mandava em
        // dobro (confirmado no push diário em 12/2026). Cada tentativa vai para o log (lib/expo-push-request).
        const { result: json } = await postExpoBatch(messages, { label: LOG_TYPE, waits: [0, 3000, 6000] });
        const data = (json.data ?? []) as { status?: string; id?: string; message?: string; details?: { error?: string } }[];
        batch.forEach((row, k) => {
          const t = data[k];
          tickets.push({ row, ticket: t });
          if (t?.status === 'ok') { sent++; return; }
          errors++;
          const code = t?.details?.error ?? (t ? 'unknown' : 'no_ticket');
          errorCodes[code] = (errorCodes[code] ?? 0) + 1;
          if (code === 'DeviceNotRegistered') dead.push(row);
        });
      } catch (e) {
        // request_failed: o lote com certeza não chegou, e a nova tentativa (retryFailedPush) pode mandar.
        // request_unconfirmed: pode ter chegado (5xx, tempo esgotado, conexão caída): não é repetido.
        const code = safeToResend(e) ? 'request_failed' : 'request_unconfirmed';
        errors += batch.length;
        errorCodes[code] = (errorCodes[code] ?? 0) + batch.length;
        batch.forEach(row => tickets.push({ row, failCode: code }));
        console.error('release-broadcast push batch error:', e);
      }
    };
    const batches: Row[][] = [];
    for (let i = 0; i < pushRows.length; i += BATCH) batches.push(pushRows.slice(i, i + BATCH));
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(4, batches.length) }, async () => {
      while (next < batches.length) await sendBatch(batches[next++]);
    }));
    result.push = { sent, errors, targeted: pushRows.length, ...(errors ? { errorCodes } : {}), deadTokensCleared: dead.length };

    // Token que o Expo já recusou no envio: apaga (só se ainda for o mesmo; o aluno pode ter reinstalado).
    for (const r of dead) {
      const { error: clrErr } = await supabase.from('charlotte_users').update({ expo_push_token: null } as never)
        .eq('id', r.id).eq('expo_push_token', r.expo_push_token!);
      if (clrErr) console.warn('release-broadcast token cleanup warn:', clrErr.message);
    }

    // Log (é ele que faz a trava de 24 h acima funcionar). Erro do banco vem no retorno, não como exceção.
    try {
      const { error: logErr } = await supabase.from('notification_logs').insert(
        tickets.map(({ row, ticket, failCode }) => {
          const ok = ticket?.status === 'ok';
          const code = ok ? null : (ticket?.details?.error ?? (ticket ? 'unknown' : (failCode ?? 'request_failed')));
          return {
            user_id: row.id,
            notification_type: LOG_TYPE,
            status: ok ? 'sent' : 'failed',
            message_title: PUSH_TITLE,
            message_body: PUSH_BODY,
            platform,
            ...(code ? { error_message: code } : {}),
            metadata: ok && ticket?.id
              ? { ticket_id: ticket.id, push_token: row.expo_push_token }
              : { push_token: row.expo_push_token, delivery: 'error', delivery_error: code },
          };
        }),
      );
      if (logErr) console.warn('release-broadcast log warn:', logErr.message);
    } catch (e) {
      console.warn('release-broadcast log warn:', e);
    }
  }

  // ── EMAIL (Resend) ─────────────────────────────────────────────────────────
  if (channels.includes('email')) {
    let sent = 0, errors = 0, logErrors = 0, attempted = 0;
    // Para antes dos 300 s da função e responde quantos faltam: é só chamar de novo para continuar.
    const deadline = startedAt + 230_000;
    for (const r of emailRows) {
      if (Date.now() > deadline) break;
      attempted++;
      const tpl = renderTemplate({
        name: r.name, userId: r.id, unsubscribeUrl: unsubscribeUrl(r.id),
        answerUrls: campaignId === 'winback' ? WINBACK_ANSWERS.map(o => ({ label: o.label, url: winbackAnswerUrl(r.id, o.id) })) : undefined,
      });
      const ok = await graphSendEmail({ to: r.email!, subject: tpl.subject, html: tpl.html });
      if (!ok) { errors++; continue; }
      sent++;
      // A view repassa NEW.* para a tabela: id e created_at precisam ir explícitos.
      const { error: logErr } = await supabase.from('notification_logs').insert({
        id: randomUUID(), created_at: new Date().toISOString(),
        user_id: r.id, notification_type: EMAIL_LOG_TYPE, status: 'sent', message_title: tpl.subject, platform,
        metadata: { version: emailVersionKey },
      });
      // Sem registro, a próxima chamada reenviaria: para aqui e avisa.
      if (logErr) { logErrors++; console.error('release-broadcast email log error:', logErr.message); break; }
    }
    result.email = {
      sent, errors, targeted: emailRows.length, alreadySent: emailAlreadySent,
      remaining: emailRows.length - attempted + errors, stoppedByTime: attempted < emailRows.length,
      ...(logErrors ? { logErrors, logError: 'Falha ao registrar o envio; parei para não reenviar. Corrija antes de chamar de novo.' } : {}),
    };
  }

  return NextResponse.json({ ok: true, ...result });
}
