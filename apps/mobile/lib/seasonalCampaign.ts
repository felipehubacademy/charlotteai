// lib/seasonalCampaign.ts — campanha sazonal mostrada no paywall. Só texto: não muda preço, teste nem nada das lojas.
// "Ano novo, vida nova": de 26/12/2026 00h a 04/01/2027 23h59 (Brasília). Fora da janela, nada aparece.
// Idioma: o do aparelho (paywall é tela do sistema, ver lib/systemLang).

export type SeasonalCampaign = { id: string; title: string; body: string };

const NEW_YEAR_FROM = Date.parse('2026-12-26T03:00:00Z');
const NEW_YEAR_TO   = Date.parse('2027-01-05T03:00:00Z');

export function activeSeasonalCampaign(isPt: boolean, now = Date.now()): SeasonalCampaign | null {
  if (now < NEW_YEAR_FROM || now >= NEW_YEAR_TO) return null;
  return isPt
    ? { id: 'anonovo', title: 'Ano novo, vida nova', body: 'Sua meta de 2027 cabe em poucos minutos por dia. Comece na primeira semana do ano.' }
    : { id: 'anonovo', title: 'New year, new you', body: 'Your 2027 goal fits in a few minutes a day. Start in the first week of the year.' };
}

/** Pushes da campanha (tipos ny_*): o toque abre o paywall. */
export const isSeasonalPush = (type: unknown) => typeof type === 'string' && /^ny_/.test(type);
