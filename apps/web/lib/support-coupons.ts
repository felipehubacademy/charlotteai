// lib/support-coupons.ts — cupons do site que estão valendo agora, em texto para a IA do suporte.
// A FAQ diz onde usar cupom; aqui vão o desconto e o preço final de cada um, calculados como no checkout
// (priceFor). Só entra cupom ativo, dentro das datas e com usos sobrando. Cache curto: cupom novo aparece em até 5 minutos.
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { priceFor, ASAAS_PRICES } from '@/lib/asaas';
import { readAll } from '@/lib/db-batch';

type CouponRow = {
  code: string; discount_pct: number; plans: string[] | null; starts_at: string | null; expires_at: string | null;
  duration_cycles: number | null; no_trial: boolean | null; max_uses: number | null;
};

const TTL = 5 * 60000;
let cache: { at: number; text: string } | null = null;

const brl = (n: number) => `R$ ${n.toFixed(2).replace('.', ',')}`;

/** Último minuto em que o cupom vale, no horário de Brasília ("06/12 às 23h59"). */
function lastMinute(expiresAt: string): string {
  const d = new Date(new Date(expiresAt).getTime() - 60000);
  const p = Object.fromEntries(new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d).map(x => [x.type, x.value]));
  return `${p.day}/${p.month} às ${p.hour}h${p.minute}`;
}

function cycles(plan: 'monthly' | 'annual', n: number | null): string {
  if (n == null) return 'em todas as cobranças';
  if (n === 1) return plan === 'annual' ? 'só no 1º ano' : 'só no 1º mês';
  return plan === 'annual' ? `nos ${n} primeiros anos` : `nos ${n} primeiros meses`;
}

export function formatCoupons(rows: CouponRow[]): string {
  const lines: string[] = [];
  for (const c of rows) {
    const plans = ((c.plans?.length ? c.plans : ['monthly', 'annual']) as string[])
      .filter((p): p is 'monthly' | 'annual' => p === 'monthly' || p === 'annual');
    for (const plan of plans) {
      const name = plan === 'annual' ? 'Plano Anual' : 'Plano Mensal';
      const full = ASAAS_PRICES[plan];
      const price = priceFor(plan, c.discount_pct);
      const parts = [
        `${c.code}: ${c.discount_pct}% de desconto no ${name}, ${cycles(plan, c.duration_cycles)}: ${brl(price)} em vez de ${brl(full)}${plan === 'annual' ? ' por ano' : ' por mês'}`,
        c.duration_cycles != null ? `depois volta ao preço normal (${brl(full)}; quem assinou pelo link de um parceiro do Queizy continua com o desconto do parceiro)` : null,
        // Sem o teste grátis da assinatura, mas o direito de desistir em 7 dias vale igual (pelo reembolso).
        c.no_trial ? 'pagamento na hora; quem desistir em até 7 dias pede o reembolso' : null,
        c.expires_at ? `vale até ${lastMinute(c.expires_at)} (horário de Brasília)` : null,
      ].filter(Boolean);
      lines.push(`- ${parts.join('; ')}.`);
    }
  }
  if (!lines.length) return '';
  return `## Cupons valendo agora (só no site, queizy.com/assinar)
Se perguntarem quanto fica a assinatura com um destes cupons, responda com estes valores. Cupom que não está nesta lista: não confirme desconto nem valor; diga que um atendente confirma.
${lines.join('\n')}`;
}

export async function getActiveCouponsText(): Promise<string> {
  if (cache && Date.now() - cache.at < TTL) return cache.text;
  let text = '';
  try {
    const now = new Date().toISOString();
    // Todas as páginas (a API para em 1.000 linhas); erro de leitura cai no catch e a IA segue sem cupons.
    const data = await readAll<CouponRow>('support-coupons', () => getSupabaseAdmin().from('coupons')
      .select('code, discount_pct, plans, starts_at, expires_at, duration_cycles, no_trial, max_uses')
      .eq('active', true)
      .or(`starts_at.is.null,starts_at.lte.${now}`)
      .or(`expires_at.is.null,expires_at.gt.${now}`)
      .order('code'));
    {
      const rows: CouponRow[] = [];
      for (const c of data) {
        if (c.max_uses != null) {
          // Cupom com limite: esgotado (pagos >= limite) não entra. Sem conseguir contar, também não.
          const { count, error: e } = await getSupabaseAdmin().from('asaas_checkouts')
            .select('id', { count: 'exact', head: true }).eq('coupon_code', c.code).eq('status', 'paid');
          if (e || (count ?? 0) >= c.max_uses) continue;
        }
        rows.push(c);
      }
      text = formatCoupons(rows);
    }
  } catch { /* sem cupons no texto: a IA segue a FAQ e escala */ }
  cache = { at: Date.now(), text };
  return text;
}
