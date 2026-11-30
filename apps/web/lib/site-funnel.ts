// lib/site-funnel.ts — passos do funil do site para quem veio de anúncio (cookie qz_utm, gravado pelo
// AdAttribution). Cada passo conta uma vez por sessão e campanha, em ad_events, ao lado da visita:
//   plans    = viu a seção de planos      checkout = abriu a página de assinatura
//   form     = começou a preencher        submit   = tocou em pagar        error = o pagamento voltou com erro
// Só nome de campanha, página de entrada e plataforma: nenhum dado pessoal.
// LGPD (desde 26/11/2026): é medição de anúncios, então só conta com o aceite dos cookies.
import { hasConsent, readConsent, CONSENT_EVENT } from '@/lib/meta-pixel';

export type FunnelStep = 'plans' | 'checkout' | 'form' | 'submit' | 'error';

function readUtm(): { c?: string; s?: string; lp?: string } | null {
  try {
    // Anúncio que leva direto a esta página: a campanha da URL vale mesmo antes de o AdAttribution gravar o cookie.
    const q = new URLSearchParams(window.location.search);
    const fromUrl = q.get('utm_campaign');
    if (fromUrl) return { c: fromUrl, s: q.get('utm_source') ?? '', lp: window.location.pathname };
    const m = document.cookie.match(/(?:^|;\s*)qz_utm=([^;]+)/);
    return m ? JSON.parse(decodeURIComponent(m[1])) : null;
  } catch { return null; }
}

// Sem aceite ainda: o passo fica só na memória desta página. Se o visitante tocar em "Aceitar" aqui mesmo,
// os passos guardados são enviados; com "Só os essenciais", são descartados. Nada sai antes do aceite.
let pending: FunnelStep[] = [];
let listening = false;

function waitForConsent(step: FunnelStep) {
  if (readConsent() === 'essential') return; // recusou: não guarda
  if (!pending.includes(step) || step === 'error') pending.push(step);
  if (listening) return;
  listening = true;
  window.addEventListener(CONSENT_EVENT, (e) => {
    const v = (e as CustomEvent).detail;
    const steps = pending;
    pending = [];
    // Depois dos outros ouvintes (o AdAttribution grava a campanha no mesmo aceite).
    if (v === 'all') setTimeout(() => steps.forEach((s) => trackFunnel(s)), 0);
  });
}

export function trackFunnel(step: FunnelStep) {
  try {
    if (!hasConsent()) { waitForConsent(step); return; } // sem aceite dos cookies: não mede ainda
    const utm = readUtm();
    if (!utm?.c) return; // sem anúncio: fora do funil por campanha
    // 'error' pode repetir (cada tentativa recusada conta); os demais, uma vez por sessão.
    if (step !== 'error') {
      const key = `qz_funnel_${step}_${utm.c}`;
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    }
    fetch('/api/ad-event', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ kind: step, campaign: utm.c, source: utm.s ?? '', path: utm.lp ?? window.location.pathname }),
    }).catch(() => {});
  } catch { /* sem cookie/sessão: segue sem medir */ }
}
