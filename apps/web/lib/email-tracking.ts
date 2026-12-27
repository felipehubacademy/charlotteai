// lib/email-tracking.ts — aberturas e cliques dos e-mails de campanha (tabela email_events).
// Abertura: imagem de 1 pixel (/api/email/o). Clique: o botão passa por /api/email/c, grava e redireciona.
// O destino do clique sai daqui (por campanha), nunca da URL: o link não serve para mandar ninguém a outro site.
// Assinatura HMAC por aluno e campanha (chave = ADMIN_SECRET), para ninguém inflar os números de outra pessoa.
// Aberturas são aproximadas: alguns aplicativos de e-mail baixam as imagens sozinhos e outros bloqueiam.
import crypto from 'crypto';

const SECRET = process.env.ADMIN_SECRET ?? '';
const SITE = 'https://queizy.com';

/** Campanhas com medição de aberturas e cliques, e para onde o botão leva (UTM por envio). */
export const TRACKED_CAMPAIGNS: Record<string, string> = {
  ny_teaser:  `${SITE}/assinar?plano=anual&destaque=anonovo&cupom=ANONOVO30&utm_source=email&utm_medium=campanha&utm_campaign=anonovo_teaser`,
  ny_open:    `${SITE}/assinar?plano=anual&destaque=anonovo&cupom=ANONOVO30&utm_source=email&utm_medium=campanha&utm_campaign=anonovo_abertura`,
  ny_habit:   `${SITE}/assinar?plano=anual&destaque=anonovo&cupom=ANONOVO30&utm_source=email&utm_medium=campanha&utm_campaign=anonovo_habito`,
  ny_ready:   `${SITE}/assinar?plano=anual&destaque=anonovo&cupom=ANONOVO30&utm_source=email&utm_medium=campanha&utm_campaign=anonovo_da_tempo`,
  ny_remind:  `${SITE}/assinar?plano=anual&destaque=anonovo&cupom=ANONOVO30&utm_source=email&utm_medium=campanha&utm_campaign=anonovo_lembrete`,
  ny_lastday: `${SITE}/assinar?plano=anual&destaque=anonovo&cupom=ANONOVO30&utm_source=email&utm_medium=campanha&utm_campaign=anonovo_ultimo_do_ano`,
  ny_newyear: `${SITE}/assinar?plano=anual&destaque=anonovo&cupom=ANONOVO30&utm_source=email&utm_medium=campanha&utm_campaign=anonovo_ano_novo`,
  ny_monday:  `${SITE}/assinar?plano=anual&destaque=anonovo&cupom=ANONOVO30&utm_source=email&utm_medium=campanha&utm_campaign=anonovo_primeira_segunda`,
};

export function trackSig(userId: string, campaign: string): string {
  if (!SECRET) return '';
  return crypto.createHmac('sha256', SECRET).update(`etrack:${userId}:${campaign}`).digest('hex').slice(0, 24);
}

export function verifyTrack(userId: string, campaign: string, sig: string): boolean {
  if (!SECRET || !userId || !campaign || !sig) return false;
  const expected = trackSig(userId, campaign);
  if (sig.length !== expected.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected)); } catch { return false; }
}

const q = (userId: string, campaign: string) =>
  `u=${encodeURIComponent(userId)}&c=${encodeURIComponent(campaign)}&s=${trackSig(userId, campaign)}`;

/** Link do botão: grava o clique e leva ao destino da campanha. Sem aluno (teste sem conta): vai direto. */
export function clickUrl(userId: string | null | undefined, campaign: string): string {
  const dest = TRACKED_CAMPAIGNS[campaign] ?? `${SITE}/assinar`;
  return userId && SECRET ? `${SITE}/api/email/c?${q(userId, campaign)}` : dest;
}

/** Pixel de abertura (vazio sem aluno). */
export function openPixel(userId: string | null | undefined, campaign: string): string {
  if (!userId || !SECRET) return '';
  return `<img src="${SITE}/api/email/o?${q(userId, campaign)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;opacity:0;" />`;
}
