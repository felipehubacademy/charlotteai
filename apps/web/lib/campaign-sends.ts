// lib/campaign-sends.ts — envios de campanha agendados (tabela campaign_sends), rodados pelo cron /api/cron/campaigns
// a cada 5 minutos, sem depender de ninguém com o computador ligado.
//
//   test_at    → manda o teste (push + e-mail) só para a conta do Felipe (TEST_USER_ID), uma vez.
//   send_at    → se aprovado no /admin, dispara para o público (release-broadcast com confirm). Sem aprovação,
//                não sai: avisa a gestão e, 2 h depois do horário, marca como expirado.
//   e-mails    → o release-broadcast para aos ~4 min e diz quantos faltam: cada rodada do cron continua de onde parou
//                (force + só e-mail), uma chamada por vez (trava lock_until), até remaining = 0.
//   bounces    → 1 h depois de terminar, marca os e-mails que voltaram (/api/admin/bounces apply).
// Toda chamada usa o mesmo endpoint e as mesmas travas do disparo manual.
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { notifyAdmins } from '@/lib/admin-push';
import { internalAuthHeader } from '@/lib/internal-auth';

export const TEST_USER_ID = 'd672eeaa-3eb6-4b69-a4b7-14ffab5846cf'; // conta do Felipe (felipe.xavier1987@gmail.com)
const SITE = 'https://queizy.com';
const LATE_LIMIT_MS = 2 * 3600_000;   // depois disso, sem disparo (nem com aprovação tardia)
const SENDING_LIMIT_MS = 3 * 3600_000; // e-mails que não terminam em 3 h: para e avisa

export type CampaignSend = {
  id: string; label: string; channels: string[]; send_at: string; test_at: string;
  approved_at: string | null; approved_by: string | null; test_sent_at: string | null; test_result: unknown;
  started_at: string | null; finished_at: string | null; bounces_at: string | null; lock_until: string | null;
  status: 'scheduled' | 'sending' | 'sent' | 'expired' | 'cancelled' | 'failed'; result: unknown;
};

export async function callAdmin(path: string, body: unknown): Promise<Record<string, any>> {
  const resp = await fetch(`${SITE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...internalAuthHeader() }, body: JSON.stringify(body),
  });
  const text = await resp.text();
  try { return { httpStatus: resp.status, ...JSON.parse(text) }; } catch { return { httpStatus: resp.status, error: text.slice(0, 200) }; }
}

export async function sendCampaignTest(id: string, channels: string[]): Promise<Record<string, any>> {
  return callAdmin('/api/admin/release-broadcast', { campaign: id, test: true, userId: TEST_USER_ID, channels });
}

/** Trava a linha por 6 min (uma rodada por vez). Devolve false se outra rodada já está com ela. */
async function lock(id: string): Promise<boolean> {
  const now = new Date();
  // Duas atualizações condicionais (trava vazia; depois, trava vencida), cada uma atômica. O filtro com or()
  // num update falhava na API ("column campaign_sends.lock_until does not exist") e nenhum teste ou envio saía.
  const until = new Date(now.getTime() + 6 * 60_000).toISOString();
  const tryLock = async (expired: boolean) => {
    let q = getSupabaseAdmin().from('campaign_sends').update({ lock_until: until } as never).eq('id', id);
    q = expired ? q.lt('lock_until', now.toISOString()) : q.is('lock_until', null);
    const { data, error } = await q.select('id');
    if (error) console.warn('[campaigns] trava falhou', id, error.message);
    return !!(data && (data as unknown[]).length);
  };
  return (await tryLock(false)) || (await tryLock(true));
}
async function save(id: string, patch: Record<string, unknown>) {
  await getSupabaseAdmin().from('campaign_sends').update({ ...patch, lock_until: null } as never).eq('id', id);
}

export async function runCampaignSends(now = Date.now()): Promise<Record<string, unknown>[]> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.from('campaign_sends').select('*')
    .in('status', ['scheduled', 'sending', 'sent']).order('send_at');
  if (error) throw new Error(error.message);
  const log: Record<string, unknown>[] = [];
  // Registro de cada rodada (o que foi lido e a decisão de teste), para conferir no log da Vercel.
  console.log('[campaigns] linhas', JSON.stringify(((data ?? []) as CampaignSend[]).map(r => ({
    id: r.id, status: r.status, test_at: r.test_at, test_sent: !!r.test_sent_at, lock_until: r.lock_until,
    testDue: r.status === 'scheduled' && !r.test_sent_at && now >= Date.parse(r.test_at) && now < Date.parse(r.send_at) + LATE_LIMIT_MS,
  }))));
  for (const r of (data ?? []) as CampaignSend[]) {
    const sendAt = Date.parse(r.send_at), testAt = Date.parse(r.test_at);

    // Bounces 1 h depois de terminar.
    if (r.status === 'sent') {
      if (!r.bounces_at && r.finished_at && r.channels.includes('email') && now > Date.parse(r.finished_at) + 3600_000 && await lock(r.id)) {
        const b = await callAdmin('/api/admin/bounces', { apply: true, since: r.started_at ?? r.send_at });
        // Só marca como feito se deu certo; falhou, tenta de novo na próxima rodada (até 3 vezes).
        const prev = (r.result ?? {}) as Record<string, any>;
        const ok = b.httpStatus === 200 && !b.error;
        const tries = Number(prev.bouncesTries ?? 0) + 1;
        await save(r.id, {
          ...(ok || tries >= 3 ? { bounces_at: new Date().toISOString() } : {}),
          result: { ...prev, bounces: b, bouncesTries: tries },
        });
        log.push({ id: r.id, action: 'bounces', b });
        return log; // uma chamada pesada por rodada
      }
      continue;
    }

    // Teste para o Felipe.
    if (r.status === 'scheduled' && !r.test_sent_at && now >= testAt && now < sendAt + LATE_LIMIT_MS && await lock(r.id)) {
      const t = await sendCampaignTest(r.id, r.channels);
      await save(r.id, { test_sent_at: new Date().toISOString(), test_result: t });
      await notifyAdmins({ title: 'Teste da campanha enviado', body: `${r.label}. Confira e aprove em Notificações > Campanhas agendadas.`, url: '/admin/notifications', tag: `camp_test_${r.id}`, category: 'pushes' }).catch(() => 0);
      log.push({ id: r.id, action: 'test', t });
      continue;
    }
    if (now < sendAt) continue;

    if (r.status === 'scheduled') {
      if (now > sendAt + LATE_LIMIT_MS) {
        await save(r.id, { status: 'expired' });
        await notifyAdmins({ title: 'Campanha não enviada', body: `${r.label}: passou do horário sem aprovação. Nada foi enviado.`, url: '/admin/notifications', tag: `camp_exp_${r.id}`, category: 'pushes' }).catch(() => 0);
        log.push({ id: r.id, action: 'expired' });
        continue;
      }
      if (!r.approved_at) {
        // Um aviso só, no horário (a trava de 'tag' agrupa no celular; aqui marca no resultado para não repetir).
        const res = (r.result ?? {}) as Record<string, unknown>;
        if (!res.waitingNotified) {
          await notifyAdmins({ title: 'Campanha esperando aprovação', body: `${r.label}: está na hora, mas falta aprovar. Sem aprovação em 2 h, não sai.`, url: '/admin/notifications', tag: `camp_wait_${r.id}`, category: 'pushes' }).catch(() => 0);
          await supabase.from('campaign_sends').update({ result: { ...res, waitingNotified: new Date().toISOString() } } as never).eq('id', r.id);
        }
        log.push({ id: r.id, action: 'waiting_approval' });
        continue;
      }
      if (!(await lock(r.id))) { log.push({ id: r.id, action: 'locked' }); return log; }
      // Começa só se continua aprovado neste instante (alguém pode ter tirado a aprovação depois da leitura).
      const { data: started } = await supabase.from('campaign_sends').update({ status: 'sending', started_at: new Date().toISOString() } as never)
        .eq('id', r.id).eq('status', 'scheduled').not('approved_at', 'is', null).select('id');
      if (!started || !(started as unknown[]).length) { await save(r.id, {}); log.push({ id: r.id, action: 'approval_changed' }); continue; }
      const out = await callAdmin('/api/admin/release-broadcast', { campaign: r.id, confirm: true, channels: r.channels });
      await finishStep(r, out, { first: out });
      log.push({ id: r.id, action: 'send', out });
      return log;
    }

    if (r.status === 'sending') {
      if (r.started_at && now > Date.parse(r.started_at) + SENDING_LIMIT_MS) {
        await save(r.id, { status: 'failed' });
        await notifyAdmins({ title: 'Campanha parou no meio', body: `${r.label}: os e-mails não terminaram em 3 h. Confira antes de continuar.`, url: '/admin/notifications', tag: `camp_fail_${r.id}`, category: 'pushes' }).catch(() => 0);
        log.push({ id: r.id, action: 'failed_timeout' });
        continue;
      }
      if (!(await lock(r.id))) { log.push({ id: r.id, action: 'locked' }); return log; }
      // Só push (ny_remind): a 1ª rodada caiu sem resposta. Nunca dispara de novo (o force passaria por cima da
      // trava de 24 h e mandaria em dobro): confere o registro e encerra.
      if (!r.channels.includes('email')) {
        const { count } = await supabase.from('notification_logs').select('id', { count: 'exact', head: true })
          .eq('notification_type', r.id).eq('status', 'sent').gte('created_at', r.started_at ?? r.send_at);
        const sentSome = (count ?? 0) > 0;
        await save(r.id, sentSome
          ? { status: 'sent', finished_at: new Date().toISOString(), result: { ...(r.result as object ?? {}), recoveredFromLogs: count } }
          : { status: 'failed', result: { ...(r.result as object ?? {}), error: 'rodada sem resposta e nenhum push registrado' } });
        if (!sentSome) await notifyAdmins({ title: 'Campanha não confirmada', body: `${r.label}: a rodada caiu e não há push registrado. Nada foi reenviado; confira antes de mandar de novo.`, url: '/admin/notifications', tag: `camp_fail_${r.id}`, category: 'pushes' }).catch(() => 0);
        log.push({ id: r.id, action: 'push_only_recovered', count });
        continue;
      }
      const out = await callAdmin('/api/admin/release-broadcast', { campaign: r.id, confirm: true, force: true, channels: ['email'] });
      const prev = (r.result ?? {}) as Record<string, any>;
      await finishStep(r, out, { ...prev, rounds: [...(prev.rounds ?? []), out.email ?? out] });
      log.push({ id: r.id, action: 'continue_email', out });
      return log;
    }
  }
  return log;
}

async function finishStep(r: CampaignSend, out: Record<string, any>, result: Record<string, unknown>) {
  const email = out.email as { remaining?: number; logErrors?: number } | undefined;
  const broken = out.httpStatus !== 200 || out.error || email?.logErrors;
  if (out.skipped) {
    // Trava de 24 h ou confirm: não manda de novo; registra e para.
    await save(r.id, { status: 'failed', result: { ...result, skipped: out.reason } });
    await notifyAdmins({ title: 'Campanha não saiu', body: `${r.label}: ${String(out.reason ?? 'bloqueada')}`, url: '/admin/notifications', tag: `camp_skip_${r.id}`, category: 'pushes' }).catch(() => 0);
    return;
  }
  if (broken) {
    await save(r.id, { status: 'failed', result: { ...result, error: out.error ?? out.logError ?? `HTTP ${out.httpStatus}` } });
    await notifyAdmins({ title: 'Erro no envio da campanha', body: `${r.label}: ${String(out.error ?? out.logError ?? out.httpStatus)}. Parei para não mandar em dobro.`, url: '/admin/notifications', tag: `camp_err_${r.id}`, category: 'pushes' }).catch(() => 0);
    return;
  }
  // Push que falhou no pedido ao serviço (request_failed): uma nova tentativa só para esses (retryFailedPush reserva
  // cada falha uma vez e pula quem já recebeu). O que continuar falhando vira aviso para a gestão; nada é reenviado a mais.
  const push = out.push as { sent?: number; errors?: number; targeted?: number; errorCodes?: Record<string, number> } | undefined;
  // Lote sem confirmação (5xx, tempo esgotado): pode ter chegado, então não é repetido. Só avisa a gestão.
  const unconfirmed = push?.errorCodes?.request_unconfirmed ?? 0;
  if (unconfirmed > 0) await notifyAdmins({ title: 'Push da campanha sem confirmação', body: `${r.label}: ${unconfirmed} pushes ficaram sem confirmação do serviço de push. Podem ter chegado; não foram repetidos, para ninguém receber em dobro.`, url: '/admin/notifications', tag: `camp_push_unconf_${r.id}`, category: 'pushes' }).catch(() => 0);
  if (push?.errorCodes?.request_failed) {
    const retry = await callAdmin('/api/admin/release-broadcast', { campaign: r.id, confirm: true, retryFailedPush: true });
    result.pushRetry = retry.push ?? retry;
    const left = Math.max(0, (push.errorCodes.request_failed ?? 0) - Number((retry.push as { sent?: number } | undefined)?.sent ?? 0));
    if (left > 0) await notifyAdmins({ title: 'Push da campanha com falhas', body: `${r.label}: ${left} pushes não saíram depois da nova tentativa. Dá para tentar de novo pelo release-broadcast (retryFailedPush).`, url: '/admin/notifications', tag: `camp_push_${r.id}`, category: 'pushes' }).catch(() => 0);
  } else if (push && push.targeted && !push.sent) {
    await notifyAdmins({ title: 'Push da campanha não saiu', body: `${r.label}: nenhum push aceito (${JSON.stringify(push.errorCodes ?? {})}).`, url: '/admin/notifications', tag: `camp_push_${r.id}`, category: 'pushes' }).catch(() => 0);
  }
  const done = !r.channels.includes('email') || (email?.remaining ?? 0) <= 0;
  await save(r.id, done ? { status: 'sent', finished_at: new Date().toISOString(), result } : { status: 'sending', result });
}
