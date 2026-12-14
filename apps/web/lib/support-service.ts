// lib/support-service.ts
import { base as emailBase, p as emailP, note as emailNote } from '@/lib/email-brand';
// Persistência + atribuição + escalonamento do suporte. Server-only (service role).
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { sendEmail as graphSendEmail } from '@/lib/microsoft-graph-email-service';
import { SupportUserContext } from '@/lib/support-agent';
import { isTasterRow, TASTE_LIVE_VOICE_SECONDS } from '@/lib/taste';
import { notifyAdmins } from '@/lib/admin-push';

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://queizy.com';

/** Início do mês em Brasília (AAAA-MM-01), igual ao reset do Live Voice no app. */
function brtMonthStart(): string {
  const d = new Date(Date.now() - 3 * 3600000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/** Contexto do aluno para o agente: pelo e-mail do contato ou pelo id já ligado à conversa. */
export async function findUserContext(email?: string | null, userId?: string | null): Promise<SupportUserContext> {
  if (!email && !userId) return { identified: false };
  const supabase = getSupabaseAdmin();
  const cols = 'id, name, email, charlotte_level, subscription_status, subscription_product, created_at, is_institutional, app_platform, app_version, live_voice_seconds_used, live_voice_reset_date, live_voice_bonus_seconds, placement_test_done';
  const q = supabase.from('charlotte_users').select(cols);
  const { data } = userId ? await q.eq('id', userId).maybeSingle() : await q.eq('email', email!.toLowerCase()).maybeSingle();
  const u = data as {
    id: string; name: string | null; email: string; charlotte_level: string | null; subscription_status: string | null;
    is_institutional: boolean | null; app_platform: string | null; app_version: string | null;
    live_voice_seconds_used: number | null; live_voice_reset_date: string | null; live_voice_bonus_seconds: number | null;
    placement_test_done: boolean | null; subscription_product: string | null; created_at: string;
  } | null;
  if (!u) return { identified: false, email: email ?? null };
  const { data: prog } = await supabase.from('charlotte_progress').select('total_xp, streak_days').eq('user_id', u.id).maybeSingle();
  const usage = await subscriptionAndUsage(u.id, u.subscription_product, u.app_platform, u.created_at).catch(() => ({}));
  const p = prog as { total_xp: number | null; streak_days: number | null } | null;
  // Mesma regra do app (lib/liveVoiceUsage.ts) e do /api/realtime-token: 20 min Premium/institucional,
  // 5 min no resto; degustação = 3 min uma vez só (sem renovação e sem bônus); bônus não vence.
  const taster = isTasterRow(u);
  const pool = taster ? TASTE_LIVE_VOICE_SECONDS : u.subscription_status === 'active' || u.is_institutional ? 1200 : 300;
  const used = !taster && (!u.live_voice_reset_date || u.live_voice_reset_date < brtMonthStart()) ? 0 : (u.live_voice_seconds_used ?? 0);
  const left = Math.max(0, pool - used) + (taster ? 0 : (u.live_voice_bonus_seconds ?? 0));
  return {
    identified: true, userId: u.id,
    name: u.name, email: u.email, level: u.charlotte_level,
    // Institucional é controle interno: para o aluno (e para a IA) é Premium ativo.
    subscription_status: u.is_institutional ? 'active' : u.subscription_status,
    // Degustação também tem acesso (ao que é grátis); o rótulo da assinatura explica o limite.
    has_access: taster || !!u.is_institutional || ['active', 'trial', 'cancelled'].includes(u.subscription_status ?? ''),
    placementTestDone: !!u.placement_test_done,
    totalXP: p?.total_xp ?? 0, streakDays: p?.streak_days ?? 0,
    liveVoiceMinutesLeft: Math.floor(left / 60),
    platform: u.app_platform, appVersion: u.app_version,
    ...usage,
  };
}

const DAY_MS = 86_400_000;

/** Por onde assinou e como tem usado o app (para a IA entender um pedido de cancelamento). */
async function subscriptionAndUsage(userId: string, product: string | null, platform: string | null, createdAt: string): Promise<Partial<SupportUserContext>> {
  const supabase = getSupabaseAdmin();
  let source: SupportUserContext['subscriptionSource'] = null;
  if ((product ?? '').startsWith('web_')) source = 'site';
  else if (product) {
    // Loja: a do último aviso do RevenueCat; sem aviso, a do celular.
    const { data: ev } = await supabase.from('rc_webhook_events').select('payload').eq('app_user_id', userId)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    const store = String((ev as { payload?: { store?: string } } | null)?.payload?.store ?? '');
    source = store === 'APP_STORE' ? 'apple' : store === 'PLAY_STORE' ? 'google' : platform === 'ios' ? 'apple' : platform === 'android' ? 'google' : null;
  }
  const plan: SupportUserContext['subscriptionPlan'] = /year|annual|anual/i.test(product ?? '') ? 'yearly' : product ? 'monthly' : null;
  const since = new Date(Date.now() - 14 * DAY_MS).toISOString();
  const [{ data: last }, { data: recent }] = await Promise.all([
    supabase.from('charlotte_practices').select('created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('charlotte_practices').select('created_at').eq('user_id', userId).gte('created_at', since).limit(1000),
  ]);
  const lastAt = (last as { created_at: string } | null)?.created_at;
  const days = new Set(((recent ?? []) as { created_at: string }[]).map(r => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(r.created_at))));
  return {
    subscriptionSource: source, subscriptionPlan: plan,
    accountAgeDays: Math.floor((Date.now() - new Date(createdAt).getTime()) / DAY_MS),
    lastPracticeDaysAgo: lastAt ? Math.floor((Date.now() - new Date(lastAt).getTime()) / DAY_MS) : null,
    activeDays14: days.size,
  };
}

export async function isMessageProcessed(graphMessageId: string): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  const { count } = await supabase
    .from('support_messages')
    .select('id', { count: 'exact', head: true })
    .eq('graph_message_id', graphMessageId);
  return (count ?? 0) > 0;
}

export async function upsertConversation(args: {
  channel: string; externalId: string; contact: string; subject?: string; userId?: string | null;
}): Promise<string> {
  // Mensagem nova do aluno. Ticket com atendente (escalated) continua com o atendente;
  // conversa encerrada ou resolvida pela IA reabre para a IA.
  const supabase = getSupabaseAdmin();
  const now = new Date().toISOString();
  const { data: existingRaw } = await supabase
    .from('support_conversations').select('id, status, user_id')
    .eq('channel', args.channel).eq('external_id', args.externalId).maybeSingle();
  const existing = existingRaw as { id: string; status: string; user_id: string | null } | null;
  if (existing?.id) {
    const patch: Record<string, unknown> = { last_message_at: now, last_inbound_at: now, updated_at: now };
    if (existing.status !== 'escalated') patch.status = 'open';
    if (!existing.user_id && args.userId) patch.user_id = args.userId;
    await supabase.from('support_conversations').update(patch).eq('id', existing.id);
    return existing.id;
  }
  const { data, error } = await supabase.from('support_conversations').insert({
    channel: args.channel, external_id: args.externalId, contact: args.contact,
    subject: args.subject ?? null, user_id: args.userId ?? null,
    status: 'open', last_message_at: now, last_inbound_at: now,
  }).select('id').single();
  if (error) throw new Error(`upsertConversation: ${error.message}`);
  return (data as { id: string }).id;
}

export async function logMessage(args: {
  conversationId: string; direction: 'in' | 'out'; author: 'user' | 'agent' | 'human' | 'system';
  body: string; intent?: string; autoSent?: boolean; graphMessageId?: string; externalId?: string; authorName?: string | null;
}): Promise<void> {
  const supabase = getSupabaseAdmin();
  await supabase.from('support_messages').insert({
    conversation_id: args.conversationId, direction: args.direction, author: args.author,
    body: args.body, intent: args.intent ?? null, auto_sent: args.autoSent ?? false,
    graph_message_id: args.graphMessageId ?? null, external_id: args.externalId ?? null,
    author_name: args.authorName ?? null,
  });
}

export async function setConversationStatus(id: string, status: string, agentId?: string | null): Promise<void> {
  const supabase = getSupabaseAdmin();
  const patch: Record<string, unknown> = { status, updated_at: new Date().toISOString() };
  if (agentId !== undefined) patch.assigned_agent_id = agentId;
  await supabase.from('support_conversations').update(patch).eq('id', id);
}

interface Agent { id: string; name: string; email: string | null; whatsapp: string | null; }

// Atribuicao balanceada: entre os atendentes ativos, escolhe o com menos casos
// escalados abertos. Retorna null se nao houver atendente cadastrado.
export async function pickAgent(): Promise<Agent | null> {
  const supabase = getSupabaseAdmin();
  const { data: agents } = await supabase
    .from('support_agents').select('id, name, email, whatsapp').eq('is_active', true);
  const list = (agents ?? []) as Agent[];
  if (!list.length) return null;
  const { data: convs } = await supabase
    .from('support_conversations').select('assigned_agent_id').eq('status', 'escalated');
  const load = new Map<string, number>();
  for (const c of (convs ?? []) as { assigned_agent_id: string | null }[]) {
    if (c.assigned_agent_id) load.set(c.assigned_agent_id, (load.get(c.assigned_agent_id) ?? 0) + 1);
  }
  return list.slice().sort((a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0))[0];
}

// Escala: vira ticket na fila do /admin, atribuído ao atendente com menos casos.
// Sem e-mail na hora: o aviso só sai se ninguém responder (ver notifyStaleTickets).
export async function escalate(args: {
  conversationId: string; contact: string; channel: string; intent: string;
  userText: string; reason: string; userContext: SupportUserContext;
}): Promise<{ assignedTo: string | null; ticketCode: string }> {
  const agent = await pickAgent();
  await setConversationStatus(args.conversationId, 'escalated', agent?.id ?? null);
  // Número do chamado (novo a cada escalonamento) para o aluno citar; ninguém assumiu ainda.
  const ticketCode = newTicketCode();
  await getSupabaseAdmin().from('support_conversations')
    .update({ sla_notified_at: null, ticket_code: ticketCode, taken_by: null, taken_at: null } as never).eq('id', args.conversationId);
  // Push na hora para a gestão (PWA do /admin); o e-mail continua só se ninguém responder.
  await notifyAdmins({ title: `Chamado ${ticketCode} para atendente`, body: `${args.contact}: ${args.userText}`.slice(0, 200), url: '/admin/support', tag: `ticket-${args.conversationId}`, category: 'ticket_new' },
    ['admin', 'manager', 'support']).catch(() => 0);
  return { assignedTo: agent?.email ?? null, ticketCode };
}

const TICKET_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // sem 0/O, 1/I/L
export function newTicketCode(): string {
  return Array.from({ length: 4 }, () => TICKET_ALPHABET[Math.floor(Math.random() * TICKET_ALPHABET.length)]).join('');
}

/** Texto do aviso de abertura do chamado (WhatsApp e chat do app). */
export function ticketOpenedText(code: string, lang: 'pt' | 'en' = 'pt'): string {
  return lang === 'en'
    ? `I opened ticket #${code} with our team. As soon as someone replies, you'll get the answer here.`
    : `Abri o chamado #${code} para a nossa equipe. Assim que alguém responder, a resposta chega por aqui.`;
}

/** Aviso de quem assumiu o atendimento (mostrado ao aluno). */
export function ticketTakenText(name: string, code: string | null, lang: 'pt' | 'en' = 'pt'): string {
  return lang === 'en'
    ? `${name}, from the Queizy team, took over your case${code ? ` #${code}` : ''}.`
    : `${name}, da equipe Queizy, assumiu o seu atendimento${code ? ` (chamado #${code})` : ''}.`;
}

const SLA_HOURS = 2;

/** Hora atual em Brasília (0–23) e dia da semana (0 = domingo). */
function brtNow() {
  const d = new Date(Date.now() - 3 * 3600000);
  return { hour: d.getUTCHours(), dow: d.getUTCDay() };
}

/**
 * Último recurso: ticket escalado sem resposta do atendente há mais de 2 h → e-mail
 * para o atendente (ou para a caixa da equipe). Só em horário comercial (seg–sáb, 8h–20h);
 * fora disso espera. Um aviso por mensagem nova do aluno.
 */
export async function notifyStaleTickets(): Promise<{ notified: number }> {
  const { hour, dow } = brtNow();
  if (dow === 0 || hour < 8 || hour >= 20) return { notified: 0 };
  const supabase = getSupabaseAdmin();
  const cutoff = new Date(Date.now() - SLA_HOURS * 3600000).toISOString();
  const { data } = await supabase.from('support_conversations')
    .select('id, channel, contact, subject, last_inbound_at, sla_notified_at, user_id, support_agents(name, email)')
    .eq('status', 'escalated').lte('last_inbound_at', cutoff).limit(50);
  let notified = 0;
  for (const c of (data ?? []) as any[]) {
    if (c.sla_notified_at && c.sla_notified_at >= c.last_inbound_at) continue;
    // Atendente já respondeu depois da última mensagem do aluno? Resposta não entregue não conta.
    const { data: human } = await supabase.from('support_messages').select('id')
      .eq('conversation_id', c.id).eq('author', 'human').gte('created_at', c.last_inbound_at)
      .or('delivery_status.is.null,delivery_status.eq.sent').limit(1);
    if (human?.length) continue;
    const { data: lastIn } = await supabase.from('support_messages').select('body')
      .eq('conversation_id', c.id).eq('direction', 'in').order('created_at', { ascending: false }).limit(1);
    const to = c.support_agents?.email || 'suporte@queizy.com';
    const horas = Math.round((Date.now() - new Date(c.last_inbound_at).getTime()) / 3600000);
    const html = `
      <div style="font-family:Arial,sans-serif;color:#16131F;">
        <h2>Ticket sem resposta há ${horas} h (${({ whatsapp: 'WhatsApp', instagram: 'Instagram', app: 'chat do app' } as Record<string, string>)[c.channel] ?? 'e-mail'})</h2>
        <p><strong>Aluno:</strong> ${c.contact}${c.subject ? ` · ${c.subject}` : ''}</p>
        <p><strong>Última mensagem:</strong></p>
        <blockquote style="border-left:3px solid #ccc;padding-left:12px;color:#333;">${String(lastIn?.[0]?.body ?? '').replace(/</g, '&lt;').slice(0, 1200)}</blockquote>
        <p><a href="${APP_URL}/admin/support">Responder no /admin</a></p>
        ${c.channel === 'whatsapp' || c.channel === 'instagram' ? `<p style="color:#888;font-size:12px;">No ${c.channel === 'whatsapp' ? 'WhatsApp' : 'Instagram'}, só dá para responder livremente até 24 h depois da última mensagem do aluno.</p>` : ''}
      </div>`;
    const ok = await graphSendEmail({ to, subject: `[Suporte] Sem resposta há ${horas} h — ${c.contact}`, html });
    await notifyAdmins({ title: `Chamado sem resposta há ${horas} h`, body: `${c.contact}${c.subject ? ` · ${c.subject}` : ''}`, url: '/admin/support', tag: `sla-${c.id}`, category: 'ticket_sla' },
      ['admin', 'manager', 'support']).catch(() => 0);
    if (ok) {
      await supabase.from('support_conversations').update({ sla_notified_at: new Date().toISOString() } as never).eq('id', c.id);
      notified++;
    }
  }
  return { notified };
}

/**
 * Encerra em silêncio (sem mensagem ao aluno) os atendimentos parados:
 * - da IA (resolvida ou aberta): 2 h sem resposta do aluno;
 * - com atendente: 24 h depois da última resposta do atendente sem retorno do aluno
 *   (é também quando o WhatsApp deixa de permitir resposta livre).
 * Se o aluno escrever depois, upsertConversation reabre como atendimento novo.
 */
export async function closeIdleConversations(): Promise<{ closed: number }> {
  const supabase = getSupabaseAdmin();
  const now = new Date().toISOString();
  const aiCutoff = new Date(Date.now() - 2 * 3600000).toISOString();
  const { data: ai } = await supabase.from('support_conversations')
    .update({ status: 'closed', updated_at: now } as never)
    .in('status', ['auto_resolved', 'open']).lte('last_message_at', aiCutoff).select('id');
  let closed = (ai ?? []).length;

  const humanCutoff = new Date(Date.now() - 24 * 3600000).toISOString();
  const { data: esc } = await supabase.from('support_conversations').select('id')
    .eq('status', 'escalated').lte('last_message_at', humanCutoff).limit(200);
  for (const c of (esc ?? []) as { id: string }[]) {
    const { data: last } = await supabase.from('support_messages').select('author, delivery_status')
      .eq('conversation_id', c.id).order('created_at', { ascending: false }).limit(1);
    const lastMsg = last?.[0] as { author: string; delivery_status: string | null } | undefined;
    if (lastMsg?.author !== 'human') {
      // Aluno só agradeceu depois da resposta do atendente: nada pendente, encerra também.
      if (lastMsg?.author !== 'user' || !(await onlyAckAfterHumanReply(c.id))) continue; // aluno esperando: segue na fila
    } else if (lastMsg.delivery_status && lastMsg.delivery_status !== 'sent') {
      continue; // resposta do atendente que não chegou ao aluno: segue na fila até alguém reenviar
    }
    await supabase.from('support_conversations').update({ status: 'closed', updated_at: now } as never).eq('id', c.id);
    closed++;
  }
  return { closed };
}

/** Corpo HTML das respostas por e-mail do suporte (agente e atendente). */
export function supportReplyHtml(text: string): string {
  // Mesmo visual de todos os e-mails do Queizy (lib/email-brand), com o texto alinhado à esquerda.
  const safe = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>');
  return emailBase(`${emailP(safe, false)}${emailNote('Equipe Queizy · Hub Academy Ltda. É só responder este e-mail para continuar a conversa.')}`);
}

// ── Quando a IA deve ficar quieta ────────────────────────────────────────────

/** Só agradecimento, "ok", "já consegui" ou emoji: não é pergunta nova. */
export function isPureAck(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[!.,\s]+/g, ' ').trim();
  if (!t) return true;
  if (/^[\p{Extended_Pictographic}\p{Emoji_Component}\s]+$/u.test(text.trim())) return true;
  // "ok mas não funcionou", "valeu, e o reembolso?": tem assunto novo.
  if (/\?|\b(mas|não|nao|porém|porem|ainda|e o|e a|but|not|still)\b/u.test(t) || text.includes('?')) return false;
  // Uma ou mais confirmações seguidas ("ok, valeu"), que podem vir depois de "recebi (aqui)"
  // ("recebi aqui, muito obrigado"). "Recebi" sozinho não conta: "recebi a cobrança de novo" é assunto.
  const ack = '(?:obrigad[oa]s?|muito obrigad[oa]s?|valeu|vlw|brigad[oa]|ok|okay|blz|beleza|show|perfeito|top|certo|entendi|ja consegui|já consegui|consegui|deu certo|resolvido|resolveu|thanks|thank you|thx|great|perfect|got it)';
  return new RegExp(`^(?:recebi(?: aqui)? )?${ack}(?: ${ack}){0,3}( [\\p{Extended_Pictographic}\\p{L} ]{0,20})?$`, 'u').test(t);
}

/**
 * Chamado com atendente em que o aluno, depois da última resposta do atendente (entregue),
 * só agradeceu ou confirmou ("recebi, muito obrigado"). Não há nada pendente: pode encerrar.
 */
async function onlyAckAfterHumanReply(conversationId: string): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  const { data } = await supabase.from('support_messages').select('author, body, delivery_status')
    .eq('conversation_id', conversationId).neq('author', 'system')
    .order('created_at', { ascending: false }).limit(20);
  const msgs = (data ?? []) as { author: string; body: string; delivery_status: string | null }[];
  const idx = msgs.findIndex(m => m.author !== 'user');
  if (idx <= 0) return false;                      // nenhuma mensagem do aluno depois da última resposta
  const lastOut = msgs[idx];
  if (lastOut.author !== 'human') return false;    // a última resposta não foi de uma pessoa da equipe
  if (lastOut.delivery_status && lastOut.delivery_status !== 'sent') return false;
  return msgs.slice(0, idx).every(m => isThanksOnly(m.body));
}

/**
 * Mais estrito que isPureAck (que só decide se a IA fica quieta): para ENCERRAR o chamado, a
 * mensagem inteira tem de ser agradecimento/confirmação, sem texto livre depois ("ok erro persiste"
 * não conta). Aceita só complementos de cortesia ("obrigado pela ajuda", "valeu demais").
 */
export function isThanksOnly(text: string): boolean {
  // Número na mensagem (final do cartão, valor, código) é dado para a equipe conferir.
  // Emoji_Component inclui dígitos, # e *: por isso só emojis completos e seus modificadores.
  if (/[0-9#*]/.test(text)) return false;
  const emoji = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]/gu;
  // Emoji só conta se for de agradecimento ou aprovação (polegar, mãos, coração, sorriso...);
  // polegar para baixo, raiva ou choro não encerram.
  const POSITIVE = new Set([...'\u{1F44D}\u{1F64F}\u{2764}\u{1F49C}\u{1F49A}\u{1F499}\u{1F9E1}\u{1F49B}\u{1F90D}\u{1FA77}\u{1F60A}\u{1F642}\u{1F600}\u{1F603}\u{1F604}\u{1F601}\u{1F970}\u{1F60D}\u{1F917}\u{1F44F}\u{2705}\u{2728}\u{1F389}\u{1F973}\u{1F44C}\u{1F4AA}\u{1FAF6}'].filter(c => /\p{Extended_Pictographic}/u.test(c)));
  const pics = text.match(/\p{Extended_Pictographic}/gu) ?? [];
  if (pics.some(c => !POSITIVE.has(c))) return false;
  if (!text.replace(emoji, '').trim() && text.trim()) return true;
  const t = text.trim().toLowerCase().replace(emoji, ' ')
    .replace(/[!.,;:\s]+/g, ' ').trim();
  if (!t || text.includes('?')) return false;
  const ack = '(?:muito obrigad[oa]s?|obrigad[oa]s?|obrigadão|valeu|vlw|brigad[oa]|ok|okay|blz|beleza|show|perfeito|top|certo|entendi|ja consegui|já consegui|consegui|deu certo|resolvido|resolveu|thanks|thank you|thx|great|perfect|got it)';
  const courtesy = '(?: (?:pela|pelo) (?:ajuda|retorno|atenção|atencao|atendimento|resposta)| demais| a vocês| a voces| mesmo| de novo| novamente| equipe| felipe)?';
  return new RegExp(`^(?:recebi(?: aqui)? )?${ack}${courtesy}(?: ${ack}${courtesy}){0,3}$`, 'u').test(t);
}

/**
 * Quem responde a próxima mensagem do aluno: a IA, ninguém (silêncio) ou o atendente.
 *  - Atendente respondeu nas últimas 2 h: a conversa é dele; a IA não entra.
 *  - Agradecimento/emoji logo depois de uma despedida (30 min): não manda outra despedida.
 */
export async function aiShouldStaySilent(conversationId: string, text: string): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  const { data } = await supabase.from('support_messages').select('author, intent, created_at')
    .eq('conversation_id', conversationId).eq('direction', 'out').order('created_at', { ascending: false }).limit(10);
  const outs = (data ?? []) as { author: string; intent: string | null; created_at: string }[];
  const now = Date.now();
  const humanRecent = outs.some(o => o.author === 'human' && now - new Date(o.created_at).getTime() < 2 * 3600000);
  if (humanRecent) return true;
  const last = outs[0];
  const closedRecently = !!last && last.intent === 'encerramento' && now - new Date(last.created_at).getTime() < 30 * 60000;
  return closedRecently && isPureAck(text);
}

/** Pedido de cancelamento: guarda o motivo (e se a IA cancelou) como nota interna da conversa,
 *  para a equipe e os Insights verem por que as pessoas cancelam. Não entra no histórico da IA. */
export async function noteCancelReason(conversationId: string, d: { intent: string; reason: string }): Promise<void> {
  // Cancelamento: motivo. E-mail errado: o que a IA conferiu (e o pedido de troca a aprovar no /admin/support).
  if ((d.intent !== 'cancelamento' && d.intent !== 'email_errado') || !d.reason) return;
  await logMessage({ conversationId, direction: 'out', author: 'system', body: d.reason, intent: d.intent }).catch(() => {});
}
