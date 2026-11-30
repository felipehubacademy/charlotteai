// lib/asaas.ts — assinatura pelo site (queizy.com/assinar) com o Asaas.
//
// Modelo (decidido em 2026-10-14):
//   - Mensal: cartão de crédito com recorrência, 7 dias grátis para quem nunca assinou
//     (o Asaas valida o cartão no checkout e faz a 1ª cobrança no 8º dia).
//   - Anual: Pix à vista ou cartão em até 12x, pago na hora (sem teste: Pix não tem cobrança
//     automática). Vale o direito de arrependimento de 7 dias.
//   - Desconto do afiliado (user_discount_pct) aplicado direto no preço.
// O cartão é digitado na página do próprio Asaas (checkout hospedado): nada de dado de cartão aqui.
//
// Env: ASAAS_API_KEY (obrigatória), ASAAS_WEBHOOK_TOKEN (token do webhook configurado no Asaas),
//      ASAAS_ENV = 'sandbox' para testar (padrão: produção).

export const ASAAS_PRICES = { monthly: 29.99, annual: 199.99 } as const;
export const WEB_TRIAL_DAYS = 7;
export const ANNUAL_MAX_INSTALLMENTS = 12;
export const WEB_PRODUCT = { monthly: 'web_monthly', annual: 'web_annual' } as const;
/** Produto gravado na conta: o anual no Pix fica separado (não renova, não tem o que cancelar). */
export const WEB_ANNUAL_PIX = 'web_annual_pix';
export type WebPlan = keyof typeof ASAAS_PRICES;

const SITE = 'https://queizy.com';

export type CouponResult =
  | { ok: true; code: string; pct: number; kind: 'coupon' | 'affiliate'; plans: WebPlan[]; affiliateCode?: string; cycles?: number | null; noTrial?: boolean; expiresAt?: string | null }
  | { ok: false; error: 'not_found' | 'expired' | 'used_up' | 'inactive' | 'not_started' };

/** Confere o cupom: primeiro cupom de campanha (tabela coupons), depois código de afiliado. */
export async function resolveCoupon(raw: unknown): Promise<CouponResult> {
  const code = String(raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code) return { ok: false, error: 'not_found' };
  const { getSupabaseAdmin } = await import('@/lib/supabase-admin');
  const supabase = getSupabaseAdmin();
  const { data: c } = await supabase.from('coupons').select('*').eq('code', code).maybeSingle();
  const row = c as { code: string; discount_pct: number; plans: string[]; active: boolean; starts_at: string | null; expires_at: string | null; max_uses: number | null; duration_cycles: number | null; no_trial?: boolean | null } | null;
  if (row) {
    if (!row.active) return { ok: false, error: 'inactive' };
    if (row.starts_at && new Date(row.starts_at).getTime() > Date.now()) return { ok: false, error: 'not_started' };
    if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) return { ok: false, error: 'expired' };
    if (row.max_uses != null) {
      // Conta as pagas e as em andamento dos últimos 30 min (checkouts em paralelo passavam do limite).
      const recent = new Date(Date.now() - 30 * 60000).toISOString();
      const { count, error: countErr } = await supabase.from('asaas_checkouts').select('id', { count: 'exact', head: true }).eq('coupon_code', code)
        .or(`status.eq.paid,and(status.eq.created,created_at.gte.${recent})`);
      // Sem conseguir contar, não libera um cupom limitado.
      if (countErr || (count ?? 0) >= row.max_uses) return { ok: false, error: 'used_up' };
    }
    // duration_cycles: quantas cobranças levam o desconto (null = todas). Depois o webhook volta ao preço cheio.
    return { ok: true, code, pct: row.discount_pct, kind: 'coupon', plans: (row.plans ?? ['monthly', 'annual']) as WebPlan[], cycles: row.duration_cycles ?? null, noTrial: !!row.no_trial, expiresAt: row.expires_at ?? null };
  }
  const { data: a } = await supabase.from('affiliates').select('code, status, user_discount_pct').eq('code', code).maybeSingle();
  const aff = a as { code: string; status: string; user_discount_pct: number } | null;
  if (aff) {
    if (aff.status !== 'active') return { ok: false, error: 'inactive' };
    return { ok: true, code, pct: Number(aff.user_discount_pct) || 0, kind: 'affiliate', plans: ['monthly', 'annual'], affiliateCode: aff.code };
  }
  return { ok: false, error: 'not_found' };
}

export const COUPON_ERROR_PT: Record<string, string> = {
  not_found: 'Cupom não encontrado.',
  expired:   'Esse cupom expirou.',
  used_up:   'Esse cupom já foi usado o máximo de vezes.',
  inactive:  'Esse cupom não está ativo.',
  not_started: 'Esse cupom ainda não está valendo.',
};

export function asaasConfigured(): boolean {
  return !!process.env.ASAAS_API_KEY;
}

function baseUrl(sandbox = false): string {
  return sandbox || process.env.ASAAS_ENV === 'sandbox' ? 'https://api-sandbox.asaas.com/v3' : 'https://api.asaas.com/v3';
}

/** Ambiente de testes do checkout próprio (ASAAS_SANDBOX_API_KEY). Nada ali é cobrança de verdade. */
export function asaasSandboxConfigured(): boolean {
  return !!process.env.ASAAS_SANDBOX_API_KEY;
}

// Equipe: o próprio e-mail com +qualquercoisa. Quem digitar esses e-mails sem ser da equipe não ganha
// nada: a conta (e o acesso de teste) fica num e-mail que só a equipe recebe.
const SANDBOX_EMAIL = /^(felipe\.xavier1987(\+[^@]*)?@gmail\.com|[^@]+@hubacademybr\.com)$/i;

/** E-mail da equipe, o único que pode usar o modo de teste (sandbox) do checkout. */
export function isSandboxEmail(email: string | null | undefined): boolean {
  return SANDBOX_EMAIL.test(String(email ?? '').trim().toLowerCase());
}

export class AsaasError extends Error {
  constructor(message: string, public status: number, public body: unknown) { super(message); }
}

async function asaas<T>(path: string, init: { method?: string; body?: unknown; sandbox?: boolean } = {}): Promise<T> {
  const key = init.sandbox ? process.env.ASAAS_SANDBOX_API_KEY : process.env.ASAAS_API_KEY;
  if (!key) throw new AsaasError(init.sandbox ? 'ASAAS_SANDBOX_API_KEY ausente' : 'ASAAS_API_KEY ausente', 503, null);
  const res = await fetch(`${baseUrl(init.sandbox)}${path}`, {
    method: init.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'Queizy', access_token: key },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: 'no-store',
  });
  const text = await res.text();
  const json = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
  if (!res.ok) {
    const msg = (json as { errors?: { description?: string }[] })?.errors?.[0]?.description ?? `Asaas ${res.status}`;
    throw new AsaasError(msg, res.status, json);
  }
  return json as T;
}

// O checkout do Asaas exige uma imagem por item: usa o ícone do app (cacheado no módulo).
let iconB64: string | null = null;
async function itemImage(): Promise<string> {
  if (iconB64) return iconB64;
  const res = await fetch(`${SITE}/icon.png`);
  iconB64 = Buffer.from(await res.arrayBuffer()).toString('base64');
  return iconB64;
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const round2 = (n: number) => Math.round(n * 100) / 100;

export function priceFor(plan: WebPlan, discountPct = 0): number {
  return round2(ASAAS_PRICES[plan] * (1 - Math.max(0, Math.min(50, discountPct)) / 100));
}

// Formas de pagamento no site.
//   monthly      cartão, recorrente mensal, 7 dias grátis (quem nunca assinou)
//   annual       cartão, recorrente anual, 7 dias grátis (quem nunca assinou), cobrança em 1x
//   annual_pix   Pix à vista (sem teste: Pix não tem cobrança automática), garantia de 7 dias
//   annual_12x   cartão parcelado em até 12x, pago na hora; a taxa do parcelamento vai no preço
export type PayMethod = 'monthly' | 'annual' | 'annual_pix' | 'annual_12x';
export const planOfMethod = (m: PayMethod): WebPlan => (m === 'monthly' ? 'monthly' : 'annual');
export const methodHasTrial = (m: PayMethod) => m === 'monthly' || m === 'annual';

// Taxa do Asaas no cartão de 7 a 12 parcelas (contrato da conta: 3,99% + R$ 0,49).
// Só o parcelado repassa a taxa; à vista, Pix e recorrente a Hub absorve.
export const INSTALLMENT_FEE_PCT = 3.99;
export const INSTALLMENT_FEE_FIXED = 0.49;
export function withInstallmentFee(value: number): number {
  return round2((value + INSTALLMENT_FEE_FIXED) / (1 - INSTALLMENT_FEE_PCT / 100));
}
export function priceForMethod(m: PayMethod, discountPct = 0): number {
  const base = priceFor(planOfMethod(m), discountPct);
  return m === 'annual_12x' ? withInstallmentFee(base) : base;
}

export interface CheckoutInput {
  method: PayMethod;
  value: number;
  trialDays: number;       // só monthly / annual
  userId: string;
  customerId: string | null; // cliente já criado no Asaas (evita o Asaas pedir endereço)
  customerData?: CheckoutCustomerData | null; // dados do pagador já preenchidos no nosso formulário
}

/** Dados do pagador que o checkout já recebe preenchidos (o aluno só digita o cartão). */
export interface CheckoutCustomerData {
  name: string; cpfCnpj: string; email: string; phone: string;
  postalCode: string; address: string; addressNumber: string; complement?: string; province: string; city: number;
}

export interface AsaasCheckout { id: string; link: string | null; status: string }

export async function createCheckout(input: CheckoutInput): Promise<AsaasCheckout> {
  const image = await itemImage();
  const m = input.method;
  const firstCharge = new Date(Date.now() + input.trialDays * 86400000);
  const trialTxt = input.trialDays > 0 ? `${input.trialDays} dias grátis, depois ` : '';
  const desc: Record<PayMethod, string> = {
    monthly:    `${trialTxt}cobrança mensal no cartão`,
    annual:     `${trialTxt}cobrança anual no cartão, em 1x`,
    annual_pix: 'Acesso completo por 12 meses, pagamento único no Pix',
    annual_12x: 'Acesso completo por 12 meses, em até 12x no cartão',
  };
  const body: Record<string, unknown> = {
    billingTypes: m === 'annual_pix' ? ['PIX'] : ['CREDIT_CARD'],
    chargeTypes: m === 'monthly' || m === 'annual' ? ['RECURRENT'] : m === 'annual_12x' ? ['INSTALLMENT'] : ['DETACHED'],
    minutesToExpire: 120,
    externalReference: input.userId,
    callback: {
      successUrl: `${SITE}/assinar/sucesso`,
      cancelUrl: `${SITE}/assinar?cancelado=1`,
      expiredUrl: `${SITE}/assinar?expirado=1`,
      // Volta sozinho para a nossa tela de sucesso depois do pagamento (sem isso o aluno parava na
      // tela "Pagamento confirmado" do processador e a conversão do navegador não disparava).
      // Exige que queizy.com seja o domínio cadastrado nos dados comerciais da conta.
      autoRedirect: true,
    },
    items: [{
      name: m === 'monthly' ? 'Queizy Mensal' : 'Queizy Anual',
      description: desc[m],
      quantity: 1,
      value: input.value,
      imageBase64: image,
    }],
  };
  if (m === 'monthly' || m === 'annual') body.subscription = { cycle: m === 'monthly' ? 'MONTHLY' : 'YEARLY', nextDueDate: ymd(firstCharge) };
  if (m === 'annual_12x') body.installment = { maxInstallmentCount: ANNUAL_MAX_INSTALLMENTS };
  // Com o cliente (ou os dados dele), o checkout só pede o cartão. Se o Asaas recusar,
  // cria sem e a própria página do Asaas pede os dados.
  let r: AsaasCheckout;
  // Se a API recusar o autoRedirect, cria sem ele (a venda nunca pode parar por isso).
  const withoutAutoRedirect = (b: Record<string, unknown>) => {
    const cb = { ...(b.callback as Record<string, unknown>) }; delete cb.autoRedirect;
    return { ...b, callback: cb };
  };
  const post = async (b: Record<string, unknown>) => {
    try { return await asaas<AsaasCheckout>('/checkouts', { method: 'POST', body: b }); }
    catch (e) {
      if (e instanceof AsaasError && e.status === 400 && JSON.stringify(e.body ?? '').toLowerCase().includes('redirect')) {
        console.warn('[asaas] autoRedirect recusado, criando sem:', e.body);
        return asaas<AsaasCheckout>('/checkouts', { method: 'POST', body: withoutAutoRedirect(b) });
      }
      throw e;
    }
  };
  // Cliente que já pagou antes: usa o cadastro dele. Senão, manda os dados do nosso formulário
  // (customerData). Os dois não podem ir juntos.
  const first = input.customerId ? { ...body, customer: input.customerId }
    : input.customerData ? { ...body, customerData: input.customerData } : null;
  try {
    r = await post(first ?? body);
  } catch (e) {
    if (!first) throw e;
    console.warn('[asaas] checkout com cliente recusado, tentando sem:', e instanceof AsaasError ? e.body : e);
    // Guarda o motivo para diagnóstico (asaas_events, evento CHECKOUT_FALLBACK).
    try {
      const { getSupabaseAdmin } = await import('@/lib/supabase-admin');
      await getSupabaseAdmin().from('asaas_events').insert({ id: `fallback_${Date.now()}`, event: 'CHECKOUT_FALLBACK', payload: { error: e instanceof AsaasError ? e.body : String(e), method: m, via: input.customerId ? 'customer' : 'customerData' } } as never);
    } catch { /* só diagnóstico */ }
    r = await post(body);
  }
  return { id: r.id, link: r.link ?? `https://www.asaas.com/checkoutSession/show?id=${r.id}`, status: r.status };
}

/** Cria (ou reaproveita) o cliente no Asaas. Endereço não é obrigatório aqui. */
export async function ensureCustomer(c: { name: string; email: string; cpfCnpj: string; phone?: string; userId: string }): Promise<string> {
  const found = await asaas<{ data: { id: string }[] }>(`/customers?cpfCnpj=${encodeURIComponent(c.cpfCnpj)}&limit=1`).catch(() => ({ data: [] }));
  if (found.data?.[0]?.id) return found.data[0].id;
  const r = await asaas<{ id: string }>('/customers', {
    method: 'POST',
    body: { name: c.name, email: c.email, cpfCnpj: c.cpfCnpj, ...(c.phone ? { mobilePhone: c.phone } : {}), externalReference: c.userId },
  });
  return r.id;
}

export interface AsaasCustomer { id: string; email: string | null; name: string; cpfCnpj: string | null }
export const getCustomer = (id: string) => asaas<AsaasCustomer>(`/customers/${id}`);

export interface AsaasSubscription { id: string; customer: string; status: string; nextDueDate: string; value: number; cycle: string; externalReference?: string | null; checkoutSession?: string | null }
export const getSubscription = (id: string) => asaas<AsaasSubscription>(`/subscriptions/${id}`);
export interface AsaasSubscriptionPayment { id: string; status: string; value: number; dueDate: string; paymentDate?: string | null; confirmedDate?: string | null; billingType?: string; deleted?: boolean; invoiceUrl?: string | null }
/** Cobranças de uma assinatura (mais recentes primeiro). */
export const subscriptionPayments = (id: string) => asaas<{ data: AsaasSubscriptionPayment[] }>(`/subscriptions/${id}/payments?limit=20`).then(r => r.data ?? []);
/** Assinaturas ativas criadas para a conta (externalReference = id da conta). No checkout da página do
 *  processador, o id da assinatura só chegava com a 1ª cobrança; aqui ele é achado na hora. */
export async function activeSubscriptionsOf(userId: string, sandbox = false, customerId?: string | null, email?: string | null): Promise<AsaasSubscription[]> {
  const r = await asaas<{ data: AsaasSubscription[] }>(`/subscriptions?externalReference=${encodeURIComponent(userId)}&status=ACTIVE&limit=10`, { sandbox });
  if (r.data?.length) return r.data;
  // A página do processador não repassa o externalReference nem devolve o cliente: busca pelo cliente
  // guardado ou pelo e-mail da conta (o mesmo que foi preenchido no checkout).
  const customers = customerId ? [customerId]
    : email ? ((await asaas<{ data: { id: string }[] }>(`/customers?email=${encodeURIComponent(email)}&limit=5`, { sandbox })).data ?? []).map(c => c.id) : [];
  const out: AsaasSubscription[] = [];
  for (const c of customers) {
    const s = await asaas<{ data: AsaasSubscription[] }>(`/subscriptions?customer=${encodeURIComponent(c)}&status=ACTIVE&limit=10`, { sandbox });
    out.push(...(s.data ?? []));
  }
  return out;
}
export const cancelSubscription = (id: string, sandbox = false) => asaas<{ deleted: boolean }>(`/subscriptions/${id}`, { method: 'DELETE', sandbox });
export const deletePayment = (id: string) => asaas<{ deleted: boolean }>(`/payments/${id}`, { method: 'DELETE' });
/** 4 últimos dígitos do cartão de uma cobrança (null no Pix). Usado para conferir quem pagou. */
export async function getPaymentCard(paymentId: string): Promise<{ last4: string | null; billingType: string }> {
  const p = await asaas<{ billingType: string; creditCard?: { creditCardNumber?: string | null } | null }>(`/payments/${encodeURIComponent(paymentId)}`);
  const n = String(p.creditCard?.creditCardNumber ?? '').replace(/\D/g, '');
  return { last4: n ? n.slice(-4) : null, billingType: p.billingType };
}
/** Troca o e-mail do cliente no Asaas (recibos e avisos de cobrança vão para o e-mail certo). */
/** Desliga os e-mails/SMS do Asaas para o aluno (cobrança criada, vencendo, removida...): o aluno
 *  recebe só os avisos do app e os nossos e-mails. */
export const disableCustomerNotifications = (customerId: string, sandbox = false) =>
  asaas<AsaasCustomer>(`/customers/${encodeURIComponent(customerId)}`, { method: 'PUT', body: { notificationDisabled: true }, sandbox });
export const updateCustomerEmail = (customerId: string, email: string) =>
  asaas<AsaasCustomer>(`/customers/${encodeURIComponent(customerId)}`, { method: 'PUT', body: { email } });
/** Quantas cobranças da assinatura já foram pagas (confirmadas ou recebidas). */
export async function paidPaymentsOf(subscriptionId: string): Promise<number> {
  const r = await asaas<{ data: { status: string }[] }>(`/payments?subscription=${encodeURIComponent(subscriptionId)}&limit=100`);
  return (r.data ?? []).filter(p => ['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'].includes(p.status)).length;
}
/** Muda o valor das próximas cobranças da assinatura (fim do desconto do cupom). */
export const updateSubscriptionValue = (id: string, value: number) =>
  asaas<AsaasSubscription>(`/subscriptions/${id}`, { method: 'POST', body: { value, updatePendingPayments: true } });
export const refundPayment = (id: string) => asaas<{ id: string; status: string }>(`/payments/${id}/refund`, { method: 'POST', body: {} });
export const refundInstallment = (id: string) => asaas<{ id: string }>(`/installments/${id}/refund`, { method: 'POST', body: {} });
export const REFUND_WINDOW_DAYS = 7;

/** Valida CPF (dígitos verificadores). Aceita só números. */
export function validCpf(raw: string): boolean {
  const c = raw.replace(/\D/g, '');
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (len: number) => {
    let s = 0;
    for (let i = 0; i < len; i++) s += Number(c[i]) * (len + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}

// ---------------------------------------------------------------------------------------------
// Checkout próprio (cartão e Pix no queizy.com). Os dados do cartão só passam por aqui a caminho
// do Asaas: nunca são gravados, nem em log (os erros do Asaas não repetem o cartão).
// `sandbox: true` usa o ambiente de testes (ASAAS_SANDBOX_API_KEY).

export interface PayerData {
  name: string; email: string; cpfCnpj: string; phone: string;
  postalCode: string; address: string; addressNumber: string; complement?: string; province: string;
}
export interface CardData { holderName: string; number: string; expiryMonth: string; expiryYear: string; ccv: string }

/** Acha o cliente pelo CPF ou cria (com endereço, que o cartão exige). */
export async function ensurePayer(p: PayerData, userId: string, sandbox: boolean): Promise<string> {
  const found = await asaas<{ data: { id: string }[] }>(`/customers?cpfCnpj=${encodeURIComponent(p.cpfCnpj)}&limit=1`, { sandbox }).catch(() => ({ data: [] }));
  if (found.data?.[0]?.id) return found.data[0].id;
  const r = await asaas<{ id: string }>('/customers', {
    method: 'POST', sandbox,
    body: {
      name: p.name, email: p.email, cpfCnpj: p.cpfCnpj, mobilePhone: p.phone, postalCode: p.postalCode,
      address: p.address, addressNumber: p.addressNumber, complement: p.complement, province: p.province,
      externalReference: userId, notificationDisabled: true,
    },
  });
  return r.id;
}

const SUB_DESC: Record<'monthly' | 'annual', string> = { monthly: 'Queizy Mensal', annual: 'Queizy Anual' };

/** Assinatura no cartão. O Asaas valida o cartão na criação; a 1ª cobrança é no fim do teste (ou hoje). */
export async function createCardSubscription(input: {
  customer: string; plan: 'monthly' | 'annual'; value: number; trialDays: number; userId: string;
  card: CardData; payer: PayerData; remoteIp: string; sandbox: boolean;
}): Promise<AsaasSubscription> {
  const first = new Date(Date.now() + input.trialDays * 86400000);
  return asaas<AsaasSubscription>('/subscriptions', {
    method: 'POST', sandbox: input.sandbox,
    body: {
      customer: input.customer, billingType: 'CREDIT_CARD', cycle: input.plan === 'monthly' ? 'MONTHLY' : 'YEARLY',
      value: input.value, nextDueDate: ymd(first), description: SUB_DESC[input.plan], externalReference: input.userId,
      creditCard: input.card,
      creditCardHolderInfo: {
        name: input.payer.name, email: input.payer.email, cpfCnpj: input.payer.cpfCnpj, postalCode: input.payer.postalCode,
        addressNumber: input.payer.addressNumber, addressComplement: input.payer.complement, phone: input.payer.phone, mobilePhone: input.payer.phone,
      },
      remoteIp: input.remoteIp,
    },
  });
}

export interface AsaasPayment {
  id: string; customer: string; subscription?: string | null; installment?: string | null; installmentNumber?: number | null;
  status: string; value: number; netValue?: number | null; billingType?: string; dueDate?: string; paymentDate?: string | null;
  confirmedDate?: string | null; externalReference?: string | null; checkoutSession?: string | null;
  invoiceUrl?: string | null; // página do Asaas onde o aluno paga a cobrança (troca o cartão ou paga no Pix)
}
export const PAID_STATUSES = ['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'];

/** Pix avulso (Anual): a cobrança e o QR code para mostrar na nossa página. */
export async function createPixPayment(input: { customer: string; value: number; userId: string; sandbox: boolean }):
  Promise<{ payment: AsaasPayment; qr: { encodedImage: string; payload: string; expirationDate: string } }> {
  const payment = await asaas<AsaasPayment>('/payments', {
    method: 'POST', sandbox: input.sandbox,
    body: {
      customer: input.customer, billingType: 'PIX', value: input.value, dueDate: ymd(new Date()),
      description: 'Queizy Anual: acesso completo por 12 meses, pagamento único no Pix', externalReference: input.userId,
    },
  });
  const qr = await asaas<{ encodedImage: string; payload: string; expirationDate: string }>(`/payments/${payment.id}/pixQrCode`, { sandbox: input.sandbox });
  return { payment, qr };
}

export const getPaymentIn = (id: string, sandbox: boolean) => asaas<AsaasPayment>(`/payments/${encodeURIComponent(id)}`, { sandbox });
export async function paymentsOfSubscription(subscriptionId: string, sandbox: boolean): Promise<AsaasPayment[]> {
  const r = await asaas<{ data: AsaasPayment[] }>(`/payments?subscription=${encodeURIComponent(subscriptionId)}&limit=10`, { sandbox });
  return r.data ?? [];
}

/** Cobranças da conta num status (todas as páginas). Usado no "A receber" do Financeiro. */
export async function paymentsByStatus(status: string, opts: { dueFrom?: string } = {}): Promise<(AsaasPayment & { estimatedCreditDate?: string | null; creditDate?: string | null })[]> {
  const out: (AsaasPayment & { estimatedCreditDate?: string | null; creditDate?: string | null })[] = [];
  const due = opts.dueFrom ? `&dueDate%5Bge%5D=${encodeURIComponent(opts.dueFrom)}` : '';
  for (let offset = 0; offset < 5000; offset += 100) {
    const page = await asaas<{ data: typeof out; hasMore: boolean }>(`/payments?status=${encodeURIComponent(status)}${due}&limit=100&offset=${offset}`);
    out.push(...(page.data ?? []));
    if (!page.hasMore) break;
  }
  return out;
}

/** Saldo disponível na conta do Asaas (já compensado, pronto para sacar). */
export async function accountBalance(): Promise<number> {
  const r = await asaas<{ balance: number }>('/finance/balance');
  return Number(r.balance ?? 0);
}

/** Uma cobrança, com o cartão salvo (token) quando a tokenização está ligada na conta. */
export const getPayment = (id: string) =>
  asaas<AsaasPayment & { creditCard?: { creditCardToken?: string | null; creditCardNumber?: string | null } | null }>(`/payments/${encodeURIComponent(id)}`);

/** Nova tentativa de cobrar uma cobrança recusada com o cartão já salvo (token). */
export const retryCardPayment = (id: string, creditCardToken: string) =>
  asaas<AsaasPayment>(`/payments/${encodeURIComponent(id)}/payWithCreditCard`, { method: 'POST', body: { creditCardToken } });
