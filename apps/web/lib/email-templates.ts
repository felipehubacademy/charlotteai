// lib/email-templates.ts
// Templates HTML dos e-mails do Queizy (visual em lib/email-brand.ts).

import { clickUrl, openPixel } from '@/lib/email-tracking';
import { base, h1, p, meta, btn, note, features, SMART_LINK } from '@/lib/email-brand';
import { escapeHtml as esc } from '@/lib/html-escape';

// Texto do usuário (nome, e-mail) vai no HTML sempre com esc(); no assunto (texto puro) vai cru.

// ── 1. Convite institucional ───────────────────────────────────────────────────

export function inviteTemplate(opts: {
  name: string;
  email: string;
  tempPassword: string;
}) {
  const subject = `Seu acesso ao Queizy est\u00e1 pronto`;
  const html = base(`
    ${h1(`Ol&aacute;, ${esc(opts.name)}.`)}
    ${p(`A equipe criou seu acesso ao Queizy.<br>Voc&ecirc; j&aacute; pode entrar e come&ccedil;ar a praticar ingl&ecirc;s com a Charlotte, sua tutora.`)}
    ${meta([
      { label: 'Email', value: esc(opts.email) },
      { label: 'Senha tempor&aacute;ria', value: `<code style="font-family:monospace;background:#f5f5f7;padding:2px 8px;border-radius:4px;">${esc(opts.tempPassword)}</code>` },
    ])}
    ${p(`No primeiro acesso voc&ecirc; ser&aacute; solicitado<br>a criar uma nova senha.`)}
    ${btn('Entrar no Queizy', SMART_LINK)}
    ${note(`D&uacute;vidas? Responda este e-mail ou escreva para contato@queizy.com.`)}
  `);
  return { subject, html };
}

// ── 2. Boas-vindas subscriber ──────────────────────────────────────────────────

export function welcomeSubscriberTemplate(opts: {
  name: string;
  level: string;
  trialEndsAt: string;
}) {
  const subject = `Bem-vindo ao Queizy, ${opts.name}`;
  const html = base(`
    ${h1(`Bem-vindo, ${esc(opts.name)}.`)}
    ${p(`Seu teste gratuito est&aacute; ativo.<br>Voc&ecirc; tem <strong style="color:#16131F;">7 dias de acesso completo</strong> para praticar ingl&ecirc;s.`)}
    ${meta([
      { label: 'N&iacute;vel', value: opts.level },
      { label: 'Acesso gratuito at&eacute;', value: opts.trialEndsAt },
    ])}
    ${btn('Come&ccedil;ar agora', SMART_LINK)}
    ${note(`Converse com a Charlotte, fa&ccedil;a li&ccedil;&otilde;es<br>e acompanhe seu progresso.`)}
  `);
  return { subject, html };
}

// ── 2b. Conta criada (degustação) ──────────────────────────────────────────────
// Sai até 5 minutos depois do cadastro (cron email-outbox → lib/signup-welcome), sem depender do app.
export function signupWelcomeTemplate(opts: { name: string }) {
  const subject = `Sua conta no Queizy está pronta, ${opts.name}`;
  const html = base(`
    ${h1(`Oi, ${esc(opts.name)}!`)}
    ${p('Sua conta no Queizy está pronta. Nos próximos 5 dias, você experimenta de graça: a cada dia libera um tópico novo da trilha, além de mensagens para praticar com a Charlotte e uma ligação curta para treinar a conversa.')}
    ${p('Quando quiser seguir sem esperar, é só assinar pelo app. Quem assina pela primeira vez ganha 7 dias grátis.')}
    ${btn('Abrir o Queizy', SMART_LINK)}
    ${note('Bons estudos!<br><strong style="color:#16131F;">Equipe Queizy</strong>')}
  `);
  return { subject, html };
}

// ── 3. Redefinicao de senha ────────────────────────────────────────────────────

export function resetPasswordTemplate(opts: {
  name: string;
  resetUrl: string;
}) {
  const subject = `Redefini\u00e7\u00e3o de senha \u2014 Queizy`;
  const html = base(`
    ${h1(`Redefini&ccedil;&atilde;o<br>de senha`)}
    ${p(`Ol&aacute;, ${esc(opts.name)}. Recebemos uma solicita&ccedil;&atilde;o para<br>redefinir a senha da sua conta Queizy.`)}
    ${btn('Criar nova senha', opts.resetUrl)}
    ${note(`Este link expira em <strong>1 hora</strong>.<br>Se voc&ecirc; n&atilde;o solicitou, ignore este email &mdash; sua senha permanece a mesma.`)}
  `);
  return { subject, html };
}

// ── 4. Trial expirando ─────────────────────────────────────────────────────────

export function trialExpiringTemplate(opts: {
  name: string;
  expiresAt: string;
}) {
  const subject = `Seu acesso gratuito expira em 2 dias`;
  const html = base(`
    ${h1(`Seu per&iacute;odo gratuito<br>est&aacute; acabando.`)}
    ${p(`Ol&aacute;, ${esc(opts.name)}. Seu acesso gratuito expira em <strong style="color:#16131F;">${opts.expiresAt}</strong>.<br>Assine agora para continuar praticando.`)}
    ${btn('Assinar o Queizy', SMART_LINK)}
    ${note(`D&uacute;vidas? Responda este e-mail ou escreva para contato@queizy.com.`)}
  `);
  return { subject, html };
}

// ── 5. Assinatura encerrada ────────────────────────────────────────────────────

export function subscriptionExpiredTemplate(opts: {
  name: string;
}) {
  const subject = `Sua assinatura do Queizy foi encerrada`;
  const html = base(`
    ${h1(`Sentimos sua falta,<br>${esc(opts.name)}.`)}
    ${p(`Sua assinatura foi encerrada e o acesso ao app foi suspenso.<br>Seu hist&oacute;rico de progresso fica salvo.`)}
    ${btn('Reativar acesso', SMART_LINK)}
    ${note(`A Charlotte est&aacute; aqui quando voc&ecirc; quiser voltar.`)}
  `);
  return { subject, html };
}

// ── Helpers extras: lista de novidades + badges das lojas ──────────────────────

export function storeBadges(appStoreUrl = 'https://apps.apple.com/app/id6760943273', playUrl = 'https://play.google.com/store/apps/details?id=com.hubacademy.charlotte'): string {
  // Badges recortados justos (mesma altura visual); larguras proporcionais.
  const APP  = 'https://queizy.com/images/store-badges/app-store-badge.png';
  const PLAY = 'https://queizy.com/images/store-badges/google-play-badge.png';
  return `<table cellpadding="0" cellspacing="0" style="margin:32px auto 0;"><tr>
    <td style="padding:0 5px;" valign="middle">
      <a href="${appStoreUrl}"><img src="${APP}" alt="Baixar na App Store" width="132" height="44" style="display:block;border:0;height:44px;width:132px;" /></a>
    </td>
    <td style="padding:0 5px;" valign="middle">
      <a href="${playUrl}"><img src="${PLAY}" alt="Dispon&iacute;vel no Google Play" width="148" height="44" style="display:block;border:0;height:44px;width:148px;" /></a>
    </td>
  </tr></table>`;
}

// ── 6. Nova versão disponível (release update) ─────────────────────────────────

export function releaseUpdateTemplate(opts: { name?: string | null; unsubscribeUrl?: string }) {
  const appStore  = 'https://apps.apple.com/app/id6760943273';
  const playStore = 'https://play.google.com/store/apps/details?id=com.hubacademy.charlotte';
  const first = esc((opts.name ?? '').trim().split(/\s+/)[0]);
  const ola = first ? `Olá, ${first}!` : 'Olá!';
  // Para quem já usava o app como Charlotte: aqui faz sentido contar a mudança de nome.
  const subject = 'A Charlotte agora é Queizy';
  const unsubscribe = opts.unsubscribeUrl
    ? `<p style="margin:12px 0 0;font-size:12px;color:#8A8494;line-height:1.7;">Não quer mais receber novidades? <a href="${opts.unsubscribeUrl}" style="color:#8A8494;text-decoration:underline;">Descadastrar</a>.</p>`
    : '';
  const html = base(`
    ${h1('Do queizy ao crazy.')}
    ${p(`${ola}<br>O app em que você pratica inglês agora se chama <strong style="color:#16131F;">Queizy</strong>, com cara nova e muita novidade. A Charlotte continua lá, como sua tutora.`)}
    ${features([
      '<strong style="color:#16131F;">Trilha nova</strong>, do seu nível: Gramática, Listening &amp; Speaking, Role-play e Guided Chat em cada tópico',
      '<strong style="color:#16131F;">Correção no fim de cada conversa</strong>, com o jeito certo de falar e o porquê',
      '<strong style="color:#16131F;">Estude junto</strong>: ache amigos pelo nome ou @, cutuque e disputem competições',
      '<strong style="color:#16131F;">Minha evolução</strong>: o que você já domina, o que vale treinar e um resumo da Charlotte toda semana',
      'Sua conta, seu progresso e sua assinatura continuam iguais',
    ])}
    ${p('Atualize o app pela loja para ver tudo isso.')}
    ${storeBadges(appStore, playStore)}
  `, unsubscribe);
  return { subject, html };
}

// ── 6b. A Família Queizy cresceu (campanha: chegada do Igorfina e do Manual do F#did@) ──────

export function familyGrowsTemplate(opts: { name?: string | null; unsubscribeUrl?: string }) {
  const appStore  = 'https://apps.apple.com/app/id6760943273';
  const playStore = 'https://play.google.com/store/apps/details?id=com.hubacademy.charlotte';
  const first = esc((opts.name ?? '').trim().split(/\s+/)[0]);
  const ola = first ? `Olá, ${first}!` : 'Olá!';
  const subject = 'A Família Queizy está crescendo';
  const unsubscribe = opts.unsubscribeUrl
    ? `<p style="margin:12px 0 0;font-size:12px;color:#8A8494;line-height:1.7;">Não quer mais receber novidades? <a href="${opts.unsubscribeUrl}" style="color:#8A8494;text-decoration:underline;">Descadastrar</a>.</p>`
    : '';
  const avatar = (src: string, alt: string) =>
    `<td style="padding:0 6px;" valign="middle"><img src="${src}" alt="${alt}" width="72" height="72" style="display:block;border:0;width:72px;height:72px;border-radius:36px;" /></td>`;
  const html = base(`
    <table cellpadding="0" cellspacing="0" style="margin:0 auto 20px;"><tr>
      ${avatar('https://queizy.com/images/charlotte-avatar.png', 'Charlotte')}
      ${avatar('https://queizy.com/images/igorfina-avatar.png', 'Igorfina')}
    </tr></table>
    ${h1('Chegou gente nova na Família.')}
    ${p(`${ola}<br>A Charlotte continua sua tutora, mas agora tem companhia: o <strong style="color:#16131F;">Igorfina</strong>, comediante e imitador, entrou para a Família Queizy. E ele chegou com uma trilha só dele.`)}
    ${features([
      '<strong style="color:#16131F;">Manual do F#did@</strong>: inglês de sobrevivência para o dia a dia e para viajar. São 10 módulos e 50 tópicos, cada um com Gramática, Listening &amp; Speaking, Role-play e Guided Chat',
      '<strong style="color:#16131F;">Imitações</strong>: em alguns tópicos ele vira o presidente exagerado ou o astro do basquete do começo ao fim',
      '<strong style="color:#16131F;">Converse com ele</strong> quando quiser: Practice &gt; Free Chat &gt; Conversar com',
      'Para abrir a trilha: Perfil &gt; Família Queizy &gt; Igorfina &gt; Ver trilha',
    ])}
    ${p('E a Família não para por aí: vem mais gente por aí. Abra o app e venha conhecer.')}
    ${storeBadges(appStore, playStore)}
  `, unsubscribe);
  return { subject, html };
}

// ── 6b2. Atualize o app (campanha: quem ainda não está na versão mais recente das lojas) ──────

// platform: aviso só da loja do aparelho do aluno (iPhone → App Store, Android → Google Play), com o link dela.
// Sem platform: texto antigo com as duas lojas.
export function appUpdateTemplate(opts: { name?: string | null; unsubscribeUrl?: string; platform?: 'ios' | 'android' | null }) {
  const appStore  = 'https://apps.apple.com/app/id6760943273';
  const playStore = 'https://play.google.com/store/apps/details?id=com.hubacademy.charlotte';
  const first = esc((opts.name ?? '').trim().split(/\s+/)[0]);
  const ola = first ? `Olá, ${first}!` : 'Olá!';
  const store = opts.platform === 'ios' ? 'App Store' : opts.platform === 'android' ? 'Google Play' : null;
  const subject = store ? `Tem versão nova do Queizy na ${store}` : 'Tem versão nova do Queizy nas lojas';
  const unsubscribe = opts.unsubscribeUrl
    ? `<p style="margin:12px 0 0;font-size:12px;color:#8A8494;line-height:1.7;">Não quer mais receber novidades? <a href="${opts.unsubscribeUrl}" style="color:#8A8494;text-decoration:underline;">Descadastrar</a>.</p>`
    : '';
  const badges = opts.platform === 'ios' ? btn('Atualizar na App Store', appStore)
    : opts.platform === 'android' ? btn('Atualizar na Google Play', playStore)
    : storeBadges(appStore, playStore);
  const html = base(`
    ${h1('Atualize o seu Queizy.')}
    ${p(`${ola}<br>Saiu uma versão nova do app ${store ? `na ${store}` : 'na App Store e na Google Play'}, com novidades, correções e melhorias. O seu aparelho ainda está com uma versão anterior.`)}
    ${p('Atualize pela loja para tudo funcionar direitinho. Sua conta, seu progresso e sua assinatura continuam iguais.')}
    ${badges}
    ${p('Já atualizou? Então está tudo certo, pode ignorar este e-mail.')}
  `, unsubscribe);
  return { subject, html };
}

// ── 6b. Campanha de volta (degustação que parou no 1º dia): "O que te fez parar?" ───────
// Cada opção é um link de 1 toque (lib/winback.ts) que grava a resposta e credita 5 min de ligação.
export function winbackTemplate(opts: { name?: string | null; unsubscribeUrl?: string; answerUrls?: { label: string; url: string }[] }) {
  const first = esc((opts.name ?? '').trim().split(/\s+/)[0]);
  const ola = first ? `Oi, ${first}!` : 'Oi!';
  const subject = 'Seu tópico grátis de hoje já está liberado';
  const unsubscribe = opts.unsubscribeUrl
    ? `<p style="margin:12px 0 0;font-size:12px;color:#8A8494;line-height:1.7;">Não quer mais receber novidades? <a href="${opts.unsubscribeUrl}" style="color:#8A8494;text-decoration:underline;">Descadastrar</a>.</p>`
    : '';
  const options = (opts.answerUrls ?? []).map(o =>
    `<tr><td style="padding:0 0 8px;"><a href="${o.url}" style="display:block;background:#F4F1EA;border:1px solid #E8E4DA;border-radius:14px;padding:13px 16px;font-size:15px;font-weight:700;color:#16131F;-webkit-text-fill-color:#16131F;text-decoration:none;text-align:left;">${o.label}</a></td></tr>`).join('');
  const html = base(`
    ${h1('Tem tópico novo te esperando.')}
    ${p(`${ola}<br>Mudamos a degustação do Queizy: agora são <strong style="color:#16131F;">5 dias com 1 tópico novo grátis por dia</strong>. O seu de hoje já está liberado na trilha.`)}
    ${btn('Fazer o tópico de hoje', SMART_LINK)}
    ${p('<strong style="color:#16131F;">Uma pergunta rápida:</strong> o que te fez parar depois do primeiro dia? Toque em uma opção e ganhe <strong style="color:#16131F;">5 minutos de ligação por voz</strong> para treinar a conversa.')}
    <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="max-width:400px;margin:8px auto 0;">${options}</table>
    ${note('Sua resposta ajuda a gente a deixar o Queizy melhor para você.')}
  `, unsubscribe);
  return { subject, html };
}

// ── 6b2. Black Friday do Anual (27 a 29/11/2026, estendida até 30/11 como Cyber Monday): teaser, oferta e último dia ──────────
// Cupom BLACK40 (40% só no 1º ano, cobra na hora: Pix ou cartão à vista, reembolso em até 7 dias).
export const BLACK_FRIDAY = { code: 'BLACK40', pct: 40, full: 'R$ 199,99', price: 'R$ 119,99', perMonth: 'cerca de R$ 10 por mês' } as const;
const bfUrl = (stage: string) => `https://queizy.com/assinar?plano=anual&cupom=${BLACK_FRIDAY.code}&utm_source=email&utm_medium=campanha&utm_campaign=blackfriday_${stage}`;
const bfPrice = () => `<p style="margin:4px 0 18px;text-align:center;font-size:15px;color:#8A8494;line-height:1.5;"><span style="text-decoration:line-through;">${BLACK_FRIDAY.full}</span><br><span style="font-size:30px;font-weight:800;color:#16131F;">${BLACK_FRIDAY.price}</span><br>no primeiro ano, ${BLACK_FRIDAY.perMonth}</p>`;
const bfFeatures = () => features([
  '<strong style="color:#16131F;">Conversa de verdade</strong> com a Charlotte, por texto ou voz, com correção na hora',
  '<strong style="color:#16131F;">Trilha do seu nível</strong>: Gramática, Listening &amp; Speaking, Role-play e Guided Chat',
  '<strong style="color:#16131F;">Família Queizy</strong>: o Igorfina e a trilha dele, o Manual do F#did@',
]);
const bfTerms = () => note('Oferta só pelo site, de 27 a 29/11 (até 23h59 de domingo), para quem ainda não assina. Pagamento na hora: Pix ou cartão à vista. Não gostou? Reembolso em até 7 dias. No cartão, a renovação do 2º ano é de R$ 199,99 e você cancela quando quiser; no Pix não renova sozinho.');

export function blackFridayTemplate(stage: 'teaser' | 'offer' | 'sat' | 'last' | 'midnight' | 'cyber' | 'cyber_midnight', opts: { name?: string | null; unsubscribeUrl?: string }) {
  const first = esc((opts.name ?? '').trim().split(/\s+/)[0]);
  const ola = first ? `Oi, ${first}!` : 'Oi!';
  const unsubscribe = opts.unsubscribeUrl
    ? `<p style="margin:12px 0 0;font-size:12px;color:#8A8494;line-height:1.7;">Não quer mais receber novidades? <a href="${opts.unsubscribeUrl}" style="color:#8A8494;text-decoration:underline;">Descadastrar</a>.</p>`
    : '';
  let subject: string; let body: string;
  if (stage === 'teaser') {
    subject = 'Sexta tem Black Friday no Queizy';
    body = `${h1('Sexta tem Black Friday.')}
      ${p(`${ola}<br>De sexta a domingo, o <strong style="color:#16131F;">Plano Anual do Queizy sai com 40% de desconto</strong>: ${BLACK_FRIDAY.price} no primeiro ano, ${BLACK_FRIDAY.perMonth}.`)}
      ${bfFeatures()}
      ${p('Na sexta de manhã a gente te manda o link com o desconto já aplicado. Até lá, que tal um tópico da trilha?')}
      ${btn('Abrir o Queizy', SMART_LINK)}`;
  } else if (stage === 'offer') {
    subject = 'Black Friday: Queizy Anual com 40% de desconto';
    body = `${h1('Começou a Black Friday.')}
      ${p(`${ola}<br>Até domingo, o Plano Anual do Queizy está com <strong style="color:#16131F;">40% de desconto</strong>:`)}
      ${bfPrice()}
      ${bfFeatures()}
      ${btn('Garantir meu desconto', bfUrl('oferta'))}
      ${bfTerms()}`;
  } else if (stage === 'sat') {
    subject = 'Ainda dá tempo: Queizy Anual com 40% de desconto';
    body = `${h1('Ainda dá tempo.')}
      ${p(`${ola}<br>A Black Friday do Queizy vai até amanhã, domingo, às 23h59. O Plano Anual segue com <strong style="color:#16131F;">40% de desconto</strong>:`)}
      ${bfPrice()}
      ${btn('Garantir meu desconto', bfUrl('sabado'))}
      ${bfTerms()}`;
  } else if (stage === 'cyber') {
    subject = 'Cyber Monday: Queizy Anual com 40% de desconto só hoje';
    body = `${h1('Cyber Monday: só hoje.')}
      ${p(`${ola}<br>Estendemos a Black Friday por mais um dia. Última chance de novembro: o Plano Anual do Queizy segue com <strong style="color:#16131F;">40% de desconto</strong> até 23h59 de hoje.`)}
      ${bfPrice()}
      ${bfFeatures()}
      ${btn('Garantir meu desconto', bfUrl('cyber_monday'))}
      ${note('Oferta só pelo site, até 23h59 de segunda, 30/11, para quem ainda não assina. Pagamento na hora: Pix ou cartão à vista. Não gostou? Reembolso em até 7 dias. No cartão, a renovação do 2º ano é de R$ 199,99 e você cancela quando quiser; no Pix não renova sozinho.')}`;
  } else if (stage === 'cyber_midnight') {
    subject = 'Acaba à meia-noite: Cyber Monday do Queizy';
    body = `${h1('Acaba à meia-noite.')}
      ${p(`${ola}<br>Último aviso da Cyber Monday: o cupom ${BLACK_FRIDAY.code} vale só até 23h59 de hoje. Depois, o Anual volta para ${BLACK_FRIDAY.full}.`)}
      ${bfPrice()}
      ${btn('Garantir meu desconto', bfUrl('cyber_meia_noite'))}
      ${note('Oferta só pelo site, até 23h59 de segunda, 30/11, para quem ainda não assina. Pagamento na hora: Pix ou cartão à vista. Não gostou? Reembolso em até 7 dias. No cartão, a renovação do 2º ano é de R$ 199,99 e você cancela quando quiser; no Pix não renova sozinho.')}`;
  } else if (stage === 'midnight') {
    subject = 'Acaba à meia-noite: Queizy Anual com 40% de desconto';
    body = `${h1('Acaba à meia-noite.')}
      ${p(`${ola}<br>Último aviso: o cupom ${BLACK_FRIDAY.code} vale só até 23h59 de hoje. Depois, o Anual volta para ${BLACK_FRIDAY.full}.`)}
      ${bfPrice()}
      ${btn('Garantir meu desconto', bfUrl('meia_noite'))}
      ${bfTerms()}`;
  } else {
    subject = 'Último dia: Queizy Anual com 40% de desconto';
    body = `${h1('Hoje é o último dia.')}
      ${p(`${ola}<br>A Black Friday do Queizy acaba hoje, às 23h59. Depois, o Anual volta para ${BLACK_FRIDAY.full}.`)}
      ${bfPrice()}
      ${btn('Garantir meu desconto', bfUrl('ultimo_dia'))}
      ${bfTerms()}`;
  }
  return { subject, html: base(body, unsubscribe) };
}
export const blackFridayTeaserTemplate = (o: { name?: string | null; unsubscribeUrl?: string }) => blackFridayTemplate('teaser', o);
export const blackFridayOfferTemplate = (o: { name?: string | null; unsubscribeUrl?: string }) => blackFridayTemplate('offer', o);
export const blackFridaySatTemplate = (o: { name?: string | null; unsubscribeUrl?: string }) => blackFridayTemplate('sat', o);
export const blackFridayLastTemplate = (o: { name?: string | null; unsubscribeUrl?: string }) => blackFridayTemplate('last', o);
export const blackFridayMidnightTemplate = (o: { name?: string | null; unsubscribeUrl?: string }) => blackFridayTemplate('midnight', o);
export const cyberMondayTemplate = (o: { name?: string | null; unsubscribeUrl?: string }) => blackFridayTemplate('cyber', o);
export const cyberMondayMidnightTemplate = (o: { name?: string | null; unsubscribeUrl?: string }) => blackFridayTemplate('cyber_midnight', o);

// ── 6b3. "Ano novo, vida nova" (26/12/2026 a 04/01/2027): sem desconto e sem cupom, planos no preço normal ──────────
// Apelo: meta de ano novo, poucos minutos por dia, a Família Queizy (Charlotte e Igorfina) em destaque.
// O Pix aparece só como forma de pagamento, sem card próprio nem explicação (pedido do Felipe, 02/12).
// O botão passa pelo contador de cliques (lib/email-tracking) e leva ao /assinar com o destaque da campanha e a UTM do envio.
export type NewYearStage = 'ny_teaser' | 'ny_open' | 'ny_habit' | 'ny_remind' | 'ny_ready' | 'ny_lastday' | 'ny_newyear' | 'ny_monday';
const nyFamily = () => {
  const avatar = (src: string, alt: string) =>
    `<td style="padding:0 6px;" valign="middle"><img src="${src}" alt="${alt}" width="64" height="64" style="display:block;border:0;width:64px;height:64px;border-radius:32px;" /></td>`;
  return `<table cellpadding="0" cellspacing="0" role="presentation" style="margin:0 auto 18px;"><tr>
      ${avatar('https://queizy.com/images/charlotte-avatar.png', 'Charlotte')}
      ${avatar('https://queizy.com/images/igorfina-avatar.png', 'Igorfina')}
    </tr></table>`;
};
// Uma lista diferente por e-mail, cada uma com um ângulo (quem lê os vários não vê a mesma coisa repetida).
const B = (t: string) => `<strong style="color:#16131F;">${t}</strong>`;
const NY_FEATURES: Partial<Record<NewYearStage, string[]>> = {
  ny_teaser: [
    `${B('Uma meta que cabe no dia')}: um tópico da trilha e uma conversa curta, em poucos minutos`,
    `${B('A Família Queizy junto')}: a Charlotte ensina, o Igorfina faz você rir enquanto treina`,
    `${B('Errar sem vergonha')}: a correção chega na hora, sem ninguém olhando`,
  ],
  ny_open: [
    `${B('Ligue e fale de verdade')}: com a Charlotte ou com o Igorfina, por voz, quando quiser`,
    `${B('Sete imitações do Igorfina')}: escolha uma e a conversa inteira vira um personagem`,
    `${B('Manual do F#did@')}: a trilha do Igorfina com o inglês de sobrevivência para o dia a dia e para viajar`,
  ],
  ny_habit: [
    `${B('Sequência de dias')}: o app conta cada dia que você treina e te lembra na hora certa`,
    `${B('Uma conversa curta por voz')}: poucos minutos com a Charlotte ou com o Igorfina já contam`,
    `${B('Revisão no ponto certo')}: as palavras que você aprendeu voltam antes de você esquecer`,
  ],
  ny_ready: [
    `${B('Começa no seu nível')}: a trilha monta o caminho a partir do que você já sabe`,
    `${B('Treino de fala de verdade')}: você ouve, repete e conversa, com correção na hora`,
    `${B('Do seu jeito')}: no celular, quando der, sem horário marcado`,
  ],
  ny_newyear: [
    `${B('Uma trilha do seu nível')}: a Charlotte monta o caminho, tópico por tópico`,
    `${B('Vocabulário que se junta sozinho')}: as palavras das aulas e das ligações viram revisão`,
    `${B('Evolução à vista')}: sequência de dias, XP e um resumo da Charlotte toda semana`,
  ],
};
const nyFeatures = (stage: NewYearStage) => features(NY_FEATURES[stage] ?? NY_FEATURES.ny_teaser!);
// Cupom da campanha (ANONOVO30, até 04/01/2027): 30% no Anual só no 1º ano, cobrado na hora (sem teste grátis:
// o público já testou o app). O botão leva o cupom aplicado (lib/email-tracking).
const nyPlans = () => `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="max-width:420px;margin:4px auto 18px;">
  <tr><td style="background:#F4F1EA;border:1px solid #E8E4DA;border-radius:14px;padding:14px 16px;font-size:15px;color:#16131F;line-height:1.55;">
    <strong>Anual com 30% de desconto no 1º ano:</strong> <s style="color:#8A8494;">R$ 199,99</s> <strong>R$ 139,99</strong>, cerca de R$ 11,67 por mês, no cartão ou no Pix<br>
    Cupom <strong>ANONOVO30</strong>, já aplicado pelo botão. Vale até 04/01, às 23h59.
  </td></tr>
</table>`;
const nyTerms = () => note('Assinatura pelo site, para quem ainda não assina. A cobrança é na hora. O desconto vale no 1º ano; depois, o Anual no cartão renova por R$ 199,99, e você cancela quando quiser. No Pix, o pagamento é único e não renova sozinho.');

export function newYearTemplate(stage: NewYearStage, opts: { name?: string | null; unsubscribeUrl?: string; userId?: string | null }) {
  const first = esc((opts.name ?? '').trim().split(/\s+/)[0]);
  const ola = first ? `Oi, ${first}!` : 'Oi!';
  const unsubscribe = opts.unsubscribeUrl
    ? `<p style="margin:12px 0 0;font-size:12px;color:#8A8494;line-height:1.7;">Não quer mais receber novidades? <a href="${opts.unsubscribeUrl}" style="color:#8A8494;text-decoration:underline;">Descadastrar</a>.</p>`
    : '';
  const go = clickUrl(opts.userId, stage);
  let subject: string; let body: string;
  if (stage === 'ny_teaser') {
    subject = 'Qual é a sua meta de 2027?';
    body = `${h1('Qual é a sua meta de 2027?')}
      ${nyFamily()}
      ${p(`${ola}<br>Se o inglês está na lista de novo, a gente tem uma proposta: em 2027, ele sai do papel com <strong style="color:#16131F;">poucos minutos por dia</strong>, conversando com a Família Queizy, no seu ritmo.`)}
      ${nyFeatures('ny_teaser')}
      ${p('Para começar 2027 já estudando, separamos um desconto de ano novo no Anual:')}
      ${nyPlans()}
      ${btn('Começar com 30% de desconto', go)}
      ${nyTerms()}`;
  } else if (stage === 'ny_habit') {
    subject = 'O segredo da meta de 2027: poucos minutos, todo dia';
    body = `${h1('Pequeno, todo dia.')}
      ${nyFamily()}
      ${p(`${ola}<br>Meta grande costuma morrer em fevereiro. O que fica é o hábito pequeno: <strong style="color:#16131F;">poucos minutos por dia</strong>, no celular, quando der. É assim que o Queizy funciona:`)}
      ${nyFeatures('ny_habit')}
      ${nyPlans()}
      ${btn('Começar meu hábito', go)}
      ${nyTerms()}`;
  } else if (stage === 'ny_ready') {
    subject = 'Dá tempo de começar 2027 já estudando';
    body = `${h1('Ainda dá tempo.')}
      ${nyFamily()}
      ${p(`${ola}<br>Faltam dois dias para 2027. Se você assinar hoje, chega na virada com os primeiros tópicos da trilha já feitos, e a meta do inglês começa andando, não no papel.`)}
      ${nyFeatures('ny_ready')}
      ${nyPlans()}
      ${btn('Começar hoje', go)}
      ${nyTerms()}`;
  } else if (stage === 'ny_lastday') {
    subject = 'Último e-mail do ano: o primeiro passo de 2027';
    body = `${h1('Último do ano.')}
      ${nyFamily()}
      ${p(`${ola}<br>Antes da virada, uma ideia simples: amanhã, enquanto todo mundo escreve a lista de metas, você já começa a sua. Assine hoje e o seu primeiro dia de inglês em 2027 é amanhã, com a Charlotte, o Igorfina e uma trilha para cada um.`)}
      ${nyPlans()}
      ${btn('Assinar e começar amanhã', go)}
      ${nyTerms()}`;
  } else if (stage === 'ny_newyear') {
    subject = 'Ano novo, vida nova: o seu inglês começa hoje';
    body = `${h1('Feliz 2027!')}
      ${nyFamily()}
      ${p(`${ola}<br>Hoje é o melhor dia para começar a meta de inglês. São <strong style="color:#16131F;">poucos minutos por dia</strong>, e a Família Queizy te acompanha desde a primeira conversa.`)}
      ${nyFeatures('ny_newyear')}
      ${nyPlans()}
      ${btn('Começar hoje', go)}
      ${nyTerms()}`;
  } else if (stage === 'ny_monday') {
    subject = 'Último dia: 30% no Anual para começar o ano';
    body = `${h1('Primeira segunda do ano.')}
      ${nyFamily()}
      ${p(`${ola}<br>É nesta semana que a meta vira rotina. Separe poucos minutos hoje: um tópico da trilha e uma conversa curta com a Charlotte ou com o Igorfina. Amanhã, de novo.`)}
      ${p(`${B('Hoje é o último dia do desconto de ano novo.')} Amanhã o Anual volta para R$ 199,99.`)}
      ${nyPlans()}
      ${btn('Começar hoje', go)}
      ${nyTerms()}`;
  } else {
    // ny_open (e ny_remind, que sai só por push e não usa e-mail).
    subject = 'Ano novo, vida nova: comece 2027 falando inglês';
    body = `${h1('Ano novo, vida nova.')}
      ${nyFamily()}
      ${p(`${ola}<br>Meta de ano novo funciona quando cabe no dia. No Queizy, são <strong style="color:#16131F;">poucos minutos por dia</strong> com a Família Queizy: a Charlotte, sua tutora, e o Igorfina, comediante e imitador, cada um com a sua trilha.`)}
      ${nyFeatures('ny_open')}
      ${p('Assine agora e chegue à primeira semana do ano com o hábito já começando.')}
      ${nyPlans()}
      ${btn('Quero começar 2027 estudando', go)}
      ${nyTerms()}`;
  }
  return { subject, html: base(body + openPixel(opts.userId, stage), unsubscribe) };
}

// ── 6c. Carrinho abandonado (assinatura pelo site): 3 lembretes ──────────────────────

export function cartRecoveryTemplate(opts: {
  stage: 1 | 2 | 3; name?: string | null; plan: 'monthly' | 'annual'; trialDays: number;
  coupon?: { code: string; pct: number; firstOnly: boolean } | null; unsubscribeUrl?: string;
}) {
  const first = esc((opts.name ?? '').trim().split(/\s+/)[0]);
  const ola = first ? `Oi, ${first}!` : 'Oi!';
  const plano = opts.plan === 'monthly' ? 'mensal' : 'anual';
  const url = `https://queizy.com/assinar?plano=${plano}&utm_source=email&utm_medium=carrinho&utm_campaign=etapa${opts.stage}${opts.stage === 3 && opts.coupon ? `&cupom=${encodeURIComponent(opts.coupon.code)}` : ''}`;
  const unsubscribe = opts.unsubscribeUrl
    ? `<p style="margin:12px 0 0;font-size:12px;color:#8A8494;line-height:1.7;">Não quer mais receber novidades? <a href="${opts.unsubscribeUrl}" style="color:#8A8494;text-decoration:underline;">Descadastrar</a>.</p>`
    : '';
  const trial = opts.trialDays > 0 ? `Começa com <strong style="color:#16131F;">${opts.trialDays} dias grátis</strong> e você cancela quando quiser.` : 'Você cancela quando quiser.';
  let subject: string; let body: string;
  if (opts.stage === 1) {
    subject = 'Faltou pouco para começar no Queizy';
    body = `${h1('Faltou pouco.')}
      ${p(`${ola}<br>Você começou a assinatura do Queizy, mas o pagamento não foi concluído. Se foi só uma pausa, dá para terminar em um minuto.`)}
      ${p(trial)}
      ${btn('Terminar minha assinatura', url)}
      ${note('Se teve algum problema no pagamento, é só responder este e-mail que a gente ajuda.')}`;
  } else if (opts.stage === 2) {
    subject = 'A Charlotte ainda está te esperando';
    body = `${h1('Seu inglês de verdade começa aqui.')}
      ${p(`${ola}<br>Ficou alguma dúvida? Olha o que vem na assinatura do Queizy:`)}
      ${features([
        '<strong style="color:#16131F;">Conversa de verdade</strong> com a Charlotte, por texto ou voz, com correção na hora',
        '<strong style="color:#16131F;">Trilha do seu nível</strong>: Gramática, Listening &amp; Speaking, Role-play e Guided Chat',
        '<strong style="color:#16131F;">Família Queizy</strong>: o Igorfina e a trilha dele, o Manual do F#did@',
        'No site, o Anual também sai no <strong style="color:#16131F;">Pix</strong>; e você cancela quando quiser',
      ])}
      ${btn('Quero começar', url)}`;
  } else {
    subject = opts.coupon ? `Um presente para você começar: ${opts.coupon.pct}% de desconto` : 'Última chamada para começar no Queizy';
    body = `${h1(opts.coupon ? `${opts.coupon.pct}% de desconto para você.` : 'Ainda dá tempo.')}
      ${p(`${ola}<br>${opts.coupon
        ? `Separamos um desconto para você começar: use o cupom <strong style="color:#16131F;">${opts.coupon.code}</strong> e ganhe ${opts.coupon.pct}% ${opts.coupon.firstOnly ? 'na primeira cobrança' : 'na assinatura'}. Ele já vai aplicado pelo botão abaixo.`
        : 'Esta é a última mensagem sobre a sua assinatura. Do queizy ao crazy: a gente vai junto até o seu inglês sair natural.'}`)}
      ${p(trial)}
      ${btn(opts.coupon ? 'Usar meu desconto' : 'Assinar agora', url)}`;
  }
  return { subject, html: base(body, unsubscribe) };
}

// ── 7. Assinatura pelo site (Asaas) ativa ──────────────────────────────────────

export function webSubscriptionWelcomeTemplate(opts: {
  name?: string | null;
  email: string;
  plan: 'monthly' | 'annual';
  trialDays: number;
  passwordUrl: string;
}) {
  const first = esc((opts.name ?? '').trim().split(/\s+/)[0]);
  const planName = opts.plan === 'monthly' ? 'Plano Mensal' : 'Plano Anual';
  const subject = first ? `${firstName(opts.name)}, bem-vindo à Família Queizy` : 'Bem-vindo à Família Queizy';
  const status = opts.trialDays > 0
    ? `Seus <strong style="color:#16131F;">${opts.trialDays} dias grátis</strong> do ${planName} começaram. A primeira cobrança no cartão é só no ${opts.trialDays + 1}º dia; se cancelar antes, não paga nada.`
    : `Seu <strong style="color:#16131F;">${planName}</strong> está ativo.`;
  const refund = opts.trialDays > 0
    ? ''
    : note('Não gostou? Em até 7 dias, peça o reembolso no app (Perfil &gt; Assinatura &gt; Gerenciar assinatura &gt; Pedir reembolso) ou respondendo este e-mail.');
  const html = base(`
    ${h1(first ? `Bem-vindo à Família Queizy, ${first}!` : 'Bem-vindo à Família Queizy!')}
    ${p('Agora é com você: conversa de verdade, correção na hora e zero vergonha de errar. A Charlotte já está te esperando.')}
    ${p(status)}
    ${meta([
      { label: 'Plano', value: planName },
      { label: 'Entre no app com', value: esc(opts.email) },
    ])}
    ${p('Ainda não tem senha? Crie agora e entre no app com este e-mail.')}
    ${btn('Criar minha senha', opts.passwordUrl)}
    ${storeBadges()}
    ${refund}
    ${note('Dúvidas? É só responder este e-mail.')}
  `);
  return { subject, html };
}

// ── Avisos da assinatura pelo site (tudo com a marca Queizy; o processador não manda nada ao aluno) ──

const PLAN_NAME = (plan: 'monthly' | 'annual') => (plan === 'monthly' ? 'Plano Mensal' : 'Plano Anual');
const firstName = (name?: string | null) => (name ?? '').trim().split(/\s+/)[0];
const MANAGE_PATH = 'Perfil &gt; Assinatura &gt; Gerenciar assinatura';

/** 2 dias antes da 1ª cobrança do teste grátis. */
export function webTrialEndingTemplate(opts: { name?: string | null; plan: 'monthly' | 'annual'; chargeDate: string; trialEnd: string; value: string }) {
  const first = esc(firstName(opts.name));
  const planName = PLAN_NAME(opts.plan);
  const subject = `Seu teste grátis do Queizy termina em ${opts.trialEnd}`;
  const html = base(`
    ${h1(first ? `${first}, seu teste grátis está acabando` : 'Seu teste grátis está acabando')}
    ${p(`Seus dias grátis do ${planName} vão até <strong style="color:#16131F;">${opts.trialEnd}</strong>. Em ${opts.chargeDate}, a assinatura começa e fazemos a primeira cobrança no cartão.`)}
    ${meta([
      { label: 'Plano', value: planName },
      { label: 'Primeira cobrança', value: opts.chargeDate },
      { label: 'Valor', value: `${opts.value}${opts.plan === 'monthly' ? ' por mês' : ' por ano'}` },
    ])}
    ${p('Quer continuar estudando? Não precisa fazer nada.')}
    ${p(`Prefere não continuar? Cancele até ${opts.trialEnd} no app, em ${MANAGE_PATH} &gt; Cancelar assinatura, e nada será cobrado.`)}
    ${btn('Abrir o Queizy', SMART_LINK)}
    ${note('Dúvidas? É só responder este e-mail.')}
  `);
  return { subject, html };
}

/** Cobrança aprovada (1ª depois do teste grátis e renovações). */
export function webPaymentReceiptTemplate(opts: { name?: string | null; plan: 'monthly' | 'annual'; method: string | null; value: string; paidAt: string; nextCharge: string | null; accessUntil: string | null; refundUntil: string | null }) {
  const first = esc(firstName(opts.name));
  const planName = PLAN_NAME(opts.plan);
  const pay = opts.method === 'annual_pix' ? 'Pix' : 'Cartão de crédito';
  const subject = `Recebemos o pagamento do seu ${planName}`;
  const rows = [
    { label: 'Plano', value: planName },
    { label: 'Valor', value: opts.value },
    { label: 'Pagamento', value: `${pay}, em ${opts.paidAt}` },
  ];
  if (opts.nextCharge) rows.push({ label: 'Próxima cobrança', value: opts.nextCharge });
  else if (opts.accessUntil) rows.push({ label: 'Acesso até', value: opts.accessUntil });
  const html = base(`
    ${h1(first ? `Tudo certo, ${first}!` : 'Pagamento confirmado')}
    ${p(`Recebemos o pagamento do seu ${planName}. Seu acesso ao Queizy continua liberado.`)}
    ${meta(rows)}
    ${opts.refundUntil ? note(`Mudou de ideia? Você pode pedir o reembolso até ${opts.refundUntil} no app, em ${MANAGE_PATH} &gt; Pedir reembolso.`) : ''}
    ${note('Dúvidas? É só responder este e-mail.')}
  `);
  return { subject, html };
}

/** Cobrança do cartão recusada (renovação ou 1ª depois do teste). */
export function webPaymentFailedTemplate(opts: {
  name?: string | null; plan: 'monthly' | 'annual'; value: string; accessUntil: string | null;
  payUrl?: string | null;                 // página do Asaas para pagar (troca o cartão ou paga no Pix)
  stage?: 'first' | 'reminder' | 'last';  // aviso na hora, lembrete (2 dias) e último lembrete (5 dias)
}) {
  const first = esc(firstName(opts.name));
  const planName = PLAN_NAME(opts.plan);
  const stage = opts.stage ?? 'first';
  const subject = stage === 'first' ? 'Não conseguimos cobrar a sua assinatura do Queizy'
    : stage === 'reminder' ? 'Seu acesso ao Queizy continua pausado'
    : 'Último aviso: a cobrança do Queizy ainda não passou';
  const title = stage === 'first' ? (first ? `${first}, a cobrança não passou` : 'A cobrança não passou')
    : stage === 'reminder' ? (first ? `${first}, falta só o pagamento` : 'Falta só o pagamento')
    : (first ? `${first}, seu acesso segue pausado` : 'Seu acesso segue pausado');
  const intro = stage === 'first'
    ? `Tentamos cobrar ${opts.value} do seu ${planName}, mas o cartão recusou. Isso costuma acontecer por falta de limite, cartão vencido ou bloqueio do banco.`
    : `A cobrança de ${opts.value} do seu ${planName} ainda não passou, e o seu acesso ao Queizy está pausado.`;
  const how = opts.payUrl
    ? 'É só tocar no botão abaixo: dá para usar outro cartão ou pagar no Pix. O acesso volta assim que o pagamento for confirmado, com todo o seu progresso.'
    : 'Confira o cartão com o seu banco e responda este e-mail: a gente te ajuda a regularizar ou trocar o cartão.';
  const html = base(`
    ${h1(title)}
    ${p(intro)}
    ${p(how)}
    ${opts.payUrl ? btn('Pagar agora', opts.payUrl) : btn('Falar com o suporte', 'mailto:suporte@queizy.com?subject=Cobran%C3%A7a%20da%20assinatura')}
    ${note(opts.payUrl
      ? 'Ficou alguma dúvida? Responda este e-mail que a gente ajuda.'
      : 'Se preferir, assine de novo em queizy.com/assinar com o mesmo e-mail: o acesso continua na mesma conta.')}
  `);
  return { subject, html };
}

/** Assinatura cancelada (pelo app ou pelo suporte). */
export function webCancelledTemplate(opts: { name?: string | null; plan: 'monthly' | 'annual'; inTrial: boolean; accessUntil: string | null }) {
  const first = esc(firstName(opts.name));
  const planName = PLAN_NAME(opts.plan);
  const subject = 'Sua assinatura do Queizy foi cancelada';
  const status = opts.inTrial
    ? `Você estava no teste grátis e nada foi cobrado. Nada será cobrado daqui para a frente.${opts.accessUntil ? ` Você continua usando o Queizy até ${opts.accessUntil}.` : ''}`
    : `Não haverá novas cobranças.${opts.accessUntil ? ` Seu acesso continua até ${opts.accessUntil}.` : ''}`;
  const html = base(`
    ${h1(first ? `${first}, sua assinatura foi cancelada` : 'Sua assinatura foi cancelada')}
    ${p(`Confirmamos o cancelamento do seu ${planName}. ${status}`)}
    ${p('Sentiremos sua falta. Se quiser voltar, é só assinar de novo com o mesmo e-mail: seu progresso continua salvo.')}
    ${btn('Assinar de novo', 'https://queizy.com/assinar')}
    ${note('Não foi você que cancelou? Responda este e-mail.')}
  `);
  return { subject, html };
}

/** Reembolso feito (ou pedido registrado, quando o processador não devolveu na hora). */
export function webRefundTemplate(opts: { name?: string | null; plan: 'monthly' | 'annual'; method: string | null; value: string; queued: boolean; pixPending?: boolean }) {
  const first = esc(firstName(opts.name));
  const planName = PLAN_NAME(opts.plan);
  const isPix = opts.method === 'annual_pix';
  // Pix pedido pelo app: o processador aceitou, mas a liberação é manual. O "foi feito" só sai com o PAYMENT_REFUNDED.
  if (opts.pixPending) {
    const html = base(`
      ${h1(first ? `${first}, recebemos seu pedido de reembolso` : 'Recebemos seu pedido de reembolso')}
      ${p(`Registramos o reembolso do seu ${planName}. No Pix, a liberação passa por uma conferência manual. O valor volta para a mesma conta do Pix assim que for liberado, e avisamos por e-mail.`)}
      ${meta([
        { label: 'Plano', value: planName },
        { label: 'Valor', value: opts.value },
        { label: 'Forma', value: 'Pix' },
      ])}
      ${p('Seu acesso ao Queizy foi encerrado e não haverá novas cobranças. Seu progresso continua salvo, se quiser voltar.')}
      ${note('Dúvidas? É só responder este e-mail.')}
    `);
    return { subject: 'Recebemos seu pedido de reembolso', html };
  }
  const subject = opts.queued ? 'Recebemos seu pedido de reembolso' : 'Seu reembolso foi feito';
  const how = isPix
    ? 'O valor voltou para a mesma conta do Pix.'
    : 'O estorno aparece na fatura do cartão em até duas faturas, conforme o seu banco.';
  const html = base(`
    ${h1(opts.queued ? (first ? `${first}, recebemos seu pedido` : 'Recebemos seu pedido') : (first ? `${first}, seu reembolso foi feito` : 'Seu reembolso foi feito'))}
    ${p(opts.queued
      ? `Registramos o pedido de reembolso do seu ${planName}. Devolvemos o valor em até 2 dias úteis e avisamos por e-mail quando sair.`
      : `Devolvemos o pagamento do seu ${planName}. ${how}`)}
    ${meta([
      { label: 'Plano', value: planName },
      { label: 'Valor', value: opts.value },
      { label: 'Forma', value: isPix ? 'Pix' : 'Cartão de crédito' },
    ])}
    ${p(opts.queued ? 'Enquanto isso, seu acesso continua.' : 'Seu acesso ao Queizy foi encerrado e não haverá novas cobranças. Seu progresso continua salvo, se quiser voltar.')}
    ${opts.queued ? '' : btn('Assinar de novo', 'https://queizy.com/assinar')}
    ${note('Dúvidas? É só responder este e-mail.')}
  `);
  return { subject, html };
}

/** Ajuda de acesso: aluno que assinou pelo site e não conseguiu entrar (ex.: link de senha que falhou do nosso lado).
 *  Tom de acompanhamento pessoal, com o passo a passo. `when` = "ontem" / "hoje" / "no dia 21/10". */
export function accessHelpTemplate(opts: { name?: string | null; email: string; when: string; passwordUrl: string }) {
  const first = esc(firstName(opts.name));
  const subject = first ? `${firstName(opts.name)}, vimos que você ainda não conseguiu entrar no Queizy` : 'Vimos que você ainda não conseguiu entrar no Queizy';
  const steps = [
    'Toque no botão <strong style="color:#16131F;">Criar minha senha</strong>, aqui embaixo. Vai abrir uma página do Queizy: digite a senha que quiser duas vezes e toque em "Salvar senha".',
    'Se ainda não tiver o app, baixe o Queizy na App Store ou no Google Play.',
    `Abra o app, toque em "Entrar" e use este e-mail (<strong style="color:#16131F;">${esc(opts.email)}</strong>) com a senha que você acabou de criar.`,
  ].map((s, i) => `<li style="margin:0 0 12px;padding-left:4px;"><strong style="color:#16131F;">${i + 1}.</strong> ${s}</li>`).join('');
  const html = base(`
    ${h1(first ? `Oi, ${first}!` : 'Oi!')}
    ${p(`Aqui é a equipe do Queizy. Estamos acompanhando de perto quem acabou de chegar e notamos que você assinou ${opts.when}, mas ainda não conseguiu entrar no app.`)}
    ${p('Descobrimos que o link de criar a senha não funcionava bem em alguns celulares e computadores, então o problema muito provavelmente foi do nosso lado. Já corrigimos, e pedimos desculpas pelo transtorno.')}
    ${p('Para entrar, são só 3 passos:')}
    <ul style="margin:8px auto 8px;padding:0;max-width:420px;font-size:15px;color:#3A3546;line-height:1.55;text-align:left;list-style:none;">${steps}</ul>
    ${btn('Criar minha senha', opts.passwordUrl)}
    ${storeBadges()}
    ${note('Se travar em qualquer passo, é só responder este e-mail que a gente te ajuda na hora.<br>Um abraço, Equipe Queizy')}
  `);
  return { subject, html };
}

/** Convite para a gestão (/admin): papel, o que a pessoa acessa e o link para criar a senha. */
export function adminInviteTemplate(opts: { name?: string | null; email: string; roleLabel: string; roleDesc: string; areas: string[]; passwordUrl: string }) {
  const first = esc(firstName(opts.name));
  const subject = `${first ? `${firstName(opts.name)}, você` : 'Você'} recebeu acesso à gestão do Queizy`;
  const html = base(`
    ${h1(first ? `Oi, ${first}!` : 'Oi!')}
    ${p(`Você recebeu acesso à gestão do Queizy como <strong style="color:#16131F;">${opts.roleLabel}</strong>. ${opts.roleDesc}`)}
    ${p('O que você vai poder fazer:')}
    ${features(opts.areas)}
    ${p(`Para entrar, crie a sua senha no botão abaixo e depois acesse <strong style="color:#16131F;">queizy.com/admin</strong> com este e-mail (<strong style="color:#16131F;">${esc(opts.email)}</strong>) e a senha que criou.`)}
    ${btn('Criar minha senha', opts.passwordUrl)}
    ${note('O link vale por pouco tempo. Se ele expirar, a própria página deixa pedir um novo.<br>Se você já tem senha no Queizy, pode ignorar o botão e entrar direto em queizy.com/admin.')}
  `);
  return { subject, html };
}

/** Aviso para quem convidou: a pessoa aceitou o convite (primeiro acesso à gestão). */
export function adminAcceptedTemplate(opts: { inviterName?: string | null; memberName?: string | null; memberEmail: string; roleLabel: string }) {
  const first = esc(firstName(opts.inviterName));
  const who = opts.memberName?.trim() || opts.memberEmail;
  const subject = `${who} aceitou o convite para a gestão do Queizy`;
  const html = base(`
    ${h1(first ? `Oi, ${first}!` : 'Oi!')}
    ${p(`<strong style="color:#16131F;">${esc(who)}</strong> (${esc(opts.memberEmail)}) aceitou o seu convite e acabou de entrar na gestão do Queizy como <strong style="color:#16131F;">${opts.roleLabel}</strong>.`)}
    ${btn('Ver a equipe', 'https://queizy.com/admin/team')}
    ${note('Para mudar o nível de acesso ou desativar a pessoa, use a tela Equipe no /admin.')}
  `);
  return { subject, html };
}

// ── Teste antigo (sem cartão) terminou: passa para a degustação ───────────────

export function legacyTrialEndedTemplate(opts: { name?: string | null; activities: number; xp: number }) {
  const first = esc((opts.name ?? '').trim().split(/\s+/)[0]);
  const subject = 'Seu teste terminou, mas você ainda tem 7 dias grátis';
  const did = opts.activities > 0
    ? `Nos últimos dias você concluiu <strong style="color:#16131F;">${opts.activities} ${opts.activities === 1 ? 'atividade' : 'atividades'}</strong> e ganhou <strong style="color:#16131F;">${opts.xp.toLocaleString('pt-BR')} XP</strong>.`
    : 'Seu teste de 7 dias terminou.';
  const html = base(`
    ${h1(`${first ? `${first}, seu` : 'Seu'} teste terminou.<br>Mas ainda tem mais.`)}
    ${p(`${did} Na loja do seu celular você ainda tem <strong style="color:#16131F;">7 dias grátis</strong> para seguir com tudo: a trilha inteira, a conversa com a Charlotte e as ligações. Se cancelar antes do fim dos 7 dias, não paga nada.`)}
    ${btn('Começar os 7 dias grátis', SMART_LINK)}
    ${p(`Prefere ir com calma? Você continua na degustação: um tópico novo da trilha por dia, por 5 dias.`)}
    ${note('Dúvidas? Responda este e-mail ou escreva para contato@queizy.com.')}
  `);
  return { subject, html };
}
