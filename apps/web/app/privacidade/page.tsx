import type { Metadata } from 'next';
import PublicHeader from '@/components/PublicHeader';
import PublicFooter from '@/components/PublicFooter';

export const metadata: Metadata = {
  title: 'Política de Privacidade — Queizy',
  description: 'Política de Privacidade do aplicativo Queizy, desenvolvido pela Hub Academy.',
  robots: { index: true, follow: true },
};

export default function PrivacidadePage() {
  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', backgroundColor: '#f9fafb' }}>
      {/* Header */}
      <PublicHeader />

      {/* Hero */}
      <div style={{ backgroundColor: '#16131F', padding: '48px 24px 56px' }}>
        <div style={{ maxWidth: 720, margin: '0 auto' }}>
          <p style={{ color: '#DCFF4A', fontSize: 12, fontWeight: 700, letterSpacing: '1.5px', textTransform: 'uppercase', margin: '0 0 12px' }}>
            Legal
          </p>
          <h1 style={{ color: '#fff', fontSize: 36, fontWeight: 800, margin: '0 0 12px', letterSpacing: '-0.5px', lineHeight: 1.2 }}>
            Política de Privacidade
          </h1>
          <p style={{ color: 'rgba(255,255,255,0.5)', fontSize: 14, margin: 0 }}>
            Última atualização: 19 de outubro de 2026
          </p>
        </div>
      </div>

      {/* Content */}
      <main style={{ maxWidth: 720, margin: '0 auto', padding: '48px 24px 80px' }}>

        <InfoBox>
          O aplicativo <strong>Queizy</strong> é desenvolvido e operado pela <strong>Hub Academy</strong>. Este documento descreve como coletamos, usamos, armazenamos e protegemos as suas informações pessoais, em conformidade com a <strong>Lei Geral de Proteção de Dados (LGPD — Lei nº 13.709/2018)</strong>.
        </InfoBox>

        <Section title="1. Quem somos">
          <p>O controlador dos seus dados pessoais é a <strong>Hub Academy</strong>, responsável pelo aplicativo Queizy.</p>
          <ContactCard
            label="Contato do Encarregado (DPO)"
            email="privacidade@queizy.com"
          />
        </Section>

        <Section title="2. Dados que coletamos">
          <DataTable rows={[
            ['Dados de cadastro', 'Nome, e-mail e senha (armazenada com hash seguro). Se você entrar com a conta de uma loja de aplicativos ou de um serviço de login, recebemos dele apenas o seu nome e o seu e-mail (ou um e-mail oculto, se você escolher essa opção), sem acesso à sua senha nem a outros dados da conta.'],
            ['Perfil público e amigos', 'Seu @, foto de perfil, nível, amigos de estudo, pedidos de amizade, cutucadas, parabéns e competições de que você participa.'],
            ['Dados de uso', 'Histórico de conversas com a IA, progresso nas lições, streak diário, nível de inglês e preferências de aprendizado. Nas ligações (Live Voice, com a Charlotte ou com a Família Queizy), guardamos a transcrição em texto, um resumo e anotações curtas da conversa para o personagem lembrar do assunto na próxima ligação; você vê e apaga cada ligação em "Conversas anteriores".'],
            ['Dados de áudio', 'Gravações de voz em exercícios de pronúncia e conversas. Na pronúncia e nas ligações (Live Voice), o áudio é processado em tempo real e não é gravado. No Free Chat, os áudios das conversas (os seus e as respostas faladas) ficam guardados por 90 dias, num espaço privado, para você ouvir de novo; depois disso, fica só o texto.'],
['Dados de dispositivo', 'Token de notificações push, sistema operacional e versão do app (para lembretes de estudo).'],
            ['Dados de pagamento', 'Processados pela App Store ou Google Play ou, na assinatura pelo site, por um parceiro de pagamentos. Na assinatura pelo site, CPF, celular e endereço informados no formulário são repassados ao parceiro de pagamentos só para a cobrança, sem ficar guardados no Queizy. Não armazenamos dados de cartão nem bancários.'],
            ['Cookies do site (queizy.com)', 'O pixel da Meta (Facebook e Instagram) e as tags do Google (Google Ads, pelo Google Tag Manager) medem visitas, início de assinatura e vendas que vieram de anúncios. A visita também é informada à Meta pelo nosso servidor (endereço IP e navegador), para a medição não depender do navegador. Na assinatura pelo site, também enviamos à Meta o seu e-mail criptografado (hash) para ligar a venda ao anúncio. Você pode bloquear ou apagar esses cookies nas configurações do seu navegador.'],
          ]} />
        </Section>

        <Section title="3. Como usamos seus dados">
          <List items={[
            'Criação e gestão da sua conta de usuário',
            'Personalização da experiência com base no seu nível e progresso',
            'Processamento de comandos de voz e geração de respostas pela IA',
            'Envio de notificações de lembrete de estudo (com sua autorização)',
            'Processamento de assinaturas premium',
            'Melhoria contínua do serviço e segurança da plataforma',
            'Cumprimento de obrigações legais e regulatórias',
          ]} />
        </Section>

        <Section title="4. Bases legais (LGPD)">
          <DataTable rows={[
            ['Execução de contrato (art. 7º, V)', 'Criação de conta, uso do app e pagamentos.'],
            ['Consentimento (art. 7º, I)', 'Notificações push e acesso ao microfone/câmera.'],
            ['Legítimo interesse (art. 7º, IX)', 'Segurança, personalização, melhoria do serviço e medição dos nossos anúncios no site.'],
            ['Obrigação legal (art. 7º, II)', 'Quando exigido por lei ou autoridade competente.'],
          ]} />
        </Section>

        <Section title="5. Compartilhamento de dados">
          <p style={{ marginBottom: 16 }}><b>O que outros alunos veem:</b> seu nome, seu @, sua foto de perfil e seu nível aparecem para outros alunos no ranking, na busca de amigos, nas conquistas recentes e nas competições. Seu e-mail nunca é mostrado. Você pode sair da busca em Perfil → Preferências → Aparecer na busca, bloquear qualquer usuário e denunciar abusos no app.</p>
          <p style={{ marginBottom: 16 }}>Não vendemos seus dados. Compartilhamos somente com os parceiros abaixo, contratualmente obrigados a protegê-los:</p>
          <DataTable rows={[
            ['Infraestrutura em nuvem', 'Banco de dados, autenticação e hospedagem do app e do site.'],
            ['Inteligência artificial', 'Geração de respostas, explicações, exercícios e resumos. Suas mensagens são processadas para gerar a resposta e não são usadas para treinar modelos.'],
            ['Voz e fala', 'Síntese de voz das falas dos personagens, reconhecimento de fala, avaliação de pronúncia e as ligações ao vivo (áudio processado em tempo real, sem gravação de voz; a transcrição guardada pelo fornecedor é apagada em até 7 dias).'],
            ['Pagamentos e assinaturas', 'Gestão das assinaturas e processamento do pagamento pelo site.'],
            ['Apple / Google', 'Distribuição do app e compras in-app.'],
            ['Autoridades públicas', 'Quando exigido por lei ou ordem judicial.'],
          ]} />
        </Section>

        <Section title="6. Inteligência Artificial e tratamento de dados">
          <p style={{ marginBottom: 14 }}>O Queizy utiliza serviços de IA de terceiros para personalizar sua experiência de aprendizado. Antes do primeiro uso, o aplicativo solicita seu consentimento explícito para o envio de dados a esses serviços.</p>
          <DataTable rows={[
            ['Respostas e exercícios', 'Suas mensagens de chat e respostas a exercícios são enviadas à OpenAI para gerar respostas personalizadas. Esses dados não são usados para treinar modelos.'],
            ['Voz dos personagens e ligações', 'O texto das respostas dos personagens é enviado à OpenAI e à ElevenLabs para síntese de voz. Nas ligações, o áudio da conversa é processado em tempo real pela OpenAI (Charlotte) ou pela ElevenLabs (demais personagens) para a resposta do personagem, junto com o seu primeiro nome, o seu nível e o assunto que você está estudando.'],
            ['Fala e pronúncia', 'O áudio capturado pelo microfone é analisado em tempo real pelo reconhecimento de fala do próprio celular (Apple ou Google), pela OpenAI (transcrição) e pela Microsoft (avaliação de pronúncia), e descartado logo depois, sem uso para treino.'],
          ]} />
          <p style={{ marginTop: 16 }}>Você pode revogar seu consentimento de uso de IA a qualquer momento entrando em contato pelo e-mail <a href="mailto:privacidade@queizy.com" style={{ color: '#6B4BFF' }}>privacidade@queizy.com</a>, ficando ciente de que o aplicativo não funcionará sem esses serviços.</p>
        </Section>

        <Section title="7. Retenção de dados">
          <List items={[
            'Dados de conta: enquanto ativa ou por até 5 anos após o encerramento',
            'Histórico de conversas: enquanto a conta estiver ativa',
            'Áudios do Free Chat: 90 dias (depois fica só o texto). Demais gravações de voz: não armazenadas',
            'Ao excluir a conta, todos os áudios e mensagens são apagados',
            'Dados de pagamento: conforme prazos legais (geralmente 5 anos)',
          ]} />
        </Section>

        <Section title="8. Seus direitos (LGPD)">
          <p style={{ marginBottom: 16 }}>Você tem os seguintes direitos em relação aos seus dados:</p>
          <List items={[
            'Confirmação da existência de tratamento',
            'Acesso aos dados',
            'Correção de dados incompletos ou incorretos',
            'Anonimização, bloqueio ou eliminação de dados desnecessários',
            'Portabilidade a outro fornecedor',
            'Eliminação de dados tratados com base em consentimento',
            'Revogação do consentimento a qualquer momento',
          ]} />
          <ContactCard
            label="Para exercer seus direitos (resposta em até 15 dias úteis)"
            email="privacidade@queizy.com"
          />
        </Section>

        <Section title="9. Segurança">
          <List items={[
            'Criptografia em trânsito (TLS/HTTPS) e em repouso',
            'Autenticação segura',
            'Senhas armazenadas com hash — nunca em texto plano',
            'Acesso restrito aos dados por equipe autorizada',
          ]} />
        </Section>

        <Section title="10. Crianças e adolescentes">
          <p>O Queizy é destinado a usuários com <strong>13 anos ou mais</strong>. Não coletamos intencionalmente dados de crianças menores de 13 anos. Em caso de coleta inadvertida, entre em contato para exclusão imediata.</p>
        </Section>

        <Section title="11. Alterações nesta política">
          <p>Notificaremos sobre mudanças significativas por e-mail ou notificação no app. O uso continuado após alterações constitui concordância com a nova versão.</p>
        </Section>

        <Section title="12. Contato e ANPD">
          <p style={{ marginBottom: 16 }}>Para dúvidas ou reclamações:</p>
          <ContactCard label="Hub Academy — DPO" email="privacidade@queizy.com" />
          <p style={{ marginTop: 16, fontSize: 14, color: '#6b7280' }}>
            Você também pode apresentar reclamação à <strong>Autoridade Nacional de Proteção de Dados (ANPD)</strong>:{' '}
            <a href="https://www.gov.br/anpd" target="_blank" rel="noopener noreferrer" style={{ color: '#6B4BFF' }}>www.gov.br/anpd</a>.
          </p>
        </Section>

      </main>

      {/* Footer */}
      <PublicFooter />
    </div>
  );
}

/* ─── Sub-components ─────────────────────────────────────────────────────── */

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section style={{ marginBottom: 40 }}>
      <h2 style={{
        fontSize: 16,
        fontWeight: 700,
        color: '#16131F',
        margin: '0 0 14px',
        paddingBottom: 10,
        borderBottom: '2px solid #DCFF4A',
        display: 'inline-block',
      }}>{title}</h2>
      <div style={{ fontSize: 15, color: '#374151', lineHeight: 1.75 }}>{children}</div>
    </section>
  );
}

function InfoBox({ children }: { children: React.ReactNode }) {
  return (
    <div style={{
      backgroundColor: '#f0fdf4',
      border: '1px solid #bbf7d0',
      borderRadius: 10,
      padding: '16px 20px',
      marginBottom: 40,
      fontSize: 15,
      color: '#374151',
      lineHeight: 1.7,
    }}>
      {children}
    </div>
  );
}

function List({ items }: { items: string[] }) {
  return (
    <ul style={{ margin: 0, paddingLeft: 20 }}>
      {items.map((item, i) => (
        <li key={i} style={{ marginBottom: 6, color: '#374151', fontSize: 15, lineHeight: 1.6 }}>{item}</li>
      ))}
    </ul>
  );
}

function DataTable({ rows }: { rows: [string, string][] }) {
  return (
    <div style={{ borderRadius: 8, overflow: 'hidden', border: '1px solid #e5e7eb' }}>
      {rows.map(([label, value], i) => (
        <div key={i} style={{
          display: 'grid',
          gridTemplateColumns: '180px 1fr',
          backgroundColor: i % 2 === 0 ? '#fff' : '#f9fafb',
          borderBottom: i < rows.length - 1 ? '1px solid #e5e7eb' : 'none',
        }}>
          <div style={{ padding: '12px 16px', fontSize: 13, fontWeight: 600, color: '#16131F', borderRight: '1px solid #e5e7eb' }}>
            {label}
          </div>
          <div style={{ padding: '12px 16px', fontSize: 14, color: '#4b5563', lineHeight: 1.6 }}>
            {value}
          </div>
        </div>
      ))}
    </div>
  );
}

function ContactCard({ label, email }: { label: string; email: string }) {
  return (
    <div style={{
      backgroundColor: '#faf5ff',
      border: '1px solid #e9d5ff',
      borderRadius: 8,
      padding: '14px 16px',
      marginTop: 12,
    }}>
      <p style={{ margin: '0 0 4px', fontSize: 12, fontWeight: 600, color: '#6B4BFF', textTransform: 'uppercase', letterSpacing: '0.5px' }}>{label}</p>
      <a href={`mailto:${email}`} style={{ color: '#6B4BFF', fontSize: 15, fontWeight: 500 }}>{email}</a>
    </div>
  );
}
