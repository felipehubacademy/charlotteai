import type { Metadata } from 'next';
import PublicHeader from '@/components/PublicHeader';
import PublicFooter from '@/components/PublicFooter';

export const metadata: Metadata = {
  title: 'Termos de Uso — Queizy',
  description: 'Termos de Uso do aplicativo Queizy, desenvolvido pela Hub Academy.',
  robots: { index: true, follow: true },
};

export default function TermosPage() {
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
            Termos de Uso
          </h1>
          <p style={{ color: 'rgba(255,255,255,0.5)', fontSize: 14, margin: 0 }}>
            Última atualização: 26 de novembro de 2026
          </p>
        </div>
      </div>

      {/* Content */}
      <main style={{ maxWidth: 720, margin: '0 auto', padding: '48px 24px 80px' }}>

        <InfoBox>
          Ao baixar, instalar ou utilizar o <strong>Queizy</strong>, você concorda com estes Termos de Uso. Se não concordar com qualquer disposição, não utilize o aplicativo. O app é desenvolvido e operado pela <strong>Hub Academy</strong>.
        </InfoBox>

        <Section title="1. Descrição do Serviço">
          <p style={{ marginBottom: 14 }}>Queizy é um aplicativo de aprendizado de inglês com inteligência artificial, com a tutora Charlotte, que oferece:</p>
          <List items={[
            'Conversas em tempo real com IA para prática de inglês',
            'Lições interativas de gramática, pronúncia e vocabulário',
            'Sistema de progresso gamificado com streaks e níveis',
            'Funcionalidades completas disponíveis mediante assinatura',
          ]} />
        </Section>

        <Section title="2. Elegibilidade">
          <List items={[
            'Você deve ter 13 anos de idade ou mais para usar o app',
            'Usuários entre 13 e 17 anos necessitam de autorização dos responsáveis legais',
            'Você deve ter capacidade legal para celebrar contratos em sua jurisdição',
          ]} />
        </Section>

        <Section title="3. Conta de Usuário">
          <p style={{ marginBottom: 14 }}>Ao criar uma conta, você é responsável por:</p>
          <List items={[
            'Manter a confidencialidade da sua senha',
            'Todas as atividades realizadas em sua conta',
            'Notificar-nos imediatamente em caso de acesso não autorizado',
          ]} />
          <p style={{ marginTop: 14 }}>É vedada a criação de contas falsas, representação de terceiros ou uso de dados de outras pessoas.</p>
        </Section>

        <Section title="4. Assinaturas e Pagamentos">
          <DataTable rows={[
            ['Período de teste', 'Quem nunca assinou tem 7 dias de acesso gratuito completo. O teste começa com o cadastro do cartão (na App Store, no Google Play ou no site) e, ao fim dos 7 dias, vira assinatura do plano escolhido, com a primeira cobrança automática. Se você cancelar durante os 7 dias, nada é cobrado.'],
            ['Cobrança', 'Automática no início de cada período (mensal ou anual) até o cancelamento.'],
            ['Preços', 'Sujeitos a alteração com aviso prévio razoável.'],
          ]} />

          {/* REVISÃO JURÍDICA PENDENTE (26/11/2026): cancelamento, arrependimento (art. 49 do CDC) e reembolso
              escritos para cobrir a venda direta pelo site (Pix e cartão). O Felipe precisa revisar com o jurídico
              antes de considerar o texto final. Regras no código: lib/site-subscription.ts (cancelamento) e
              app/api/checkout/asaas/route.ts (action 'refund', REFUND_WINDOW_DAYS = 7, contados do 1º pagamento).
              Decisão do Felipe em 30/11/2026: o reembolso de 7 dias vale só para o 1º pagamento, não para renovações. */}
          <p style={{ marginTop: 22, marginBottom: 10, fontWeight: 700 }}>Cancelamento</p>
          <List items={[
            'Assinatura pela App Store ou pelo Google Play: cancele a qualquer momento nas configurações de assinaturas da loja (no app, Perfil > Assinatura > Gerenciar assinatura abre essa tela).',
            'Assinatura pelo site (queizy.com): cancele a qualquer momento no app, em Perfil > Assinatura > Gerenciar assinatura, ou pelo e-mail suporte@queizy.com. O cancelamento interrompe as renovações futuras, e o acesso continua até o fim do período já pago. Se você cancelar durante os dias grátis, nada é cobrado. O plano Anual pago no Pix não renova sozinho.',
          ]} />

          <p style={{ marginTop: 22, marginBottom: 10, fontWeight: 700 }}>Direito de arrependimento e reembolso</p>
          <List items={[
            'Compras na App Store ou no Google Play: o reembolso segue as políticas da Apple ou do Google e é pedido diretamente na loja.',
            'Compras pelo site (Pix ou cartão de crédito): você pode desistir da compra em até 7 (sete) dias, contados do pagamento ou, na assinatura que começa com dias grátis, da primeira cobrança, conforme o art. 49 do Código de Defesa do Consumidor. Esse direito vale para a contratação, ou seja, para o primeiro pagamento da assinatura; as renovações seguintes não são reembolsáveis, mas você pode cancelar a qualquer momento para que não haja novas cobranças. Devolvemos o valor integral pago, pelo mesmo meio de pagamento, e o acesso aos recursos da assinatura termina quando o reembolso é feito. Para pedir, use o app, em Perfil > Assinatura > Gerenciar assinatura > Pedir reembolso, ou escreva para suporte@queizy.com com o e-mail da sua conta. No cartão de crédito, o estorno é pedido à administradora do cartão em até 2 dias úteis e aparece na fatura conforme o prazo dela (em geral, em até duas faturas). No Pix, o valor volta para a mesma conta que fez o pagamento, em até 2 dias úteis (em geral, na hora).',
          ]} />
        </Section>

        <Section title="5. Uso Aceitável">
          <p style={{ marginBottom: 14 }}>É estritamente proibido:</p>
          <List items={[
            'Usar o app para fins ilegais, difamatórios, abusivos ou prejudiciais',
            'Tentar fazer engenharia reversa, descompilar ou modificar o aplicativo',
            'Utilizar bots, scripts ou automações não autorizadas',
            'Compartilhar sua conta com terceiros',
            'Reproduzir ou explorar comercialmente o conteúdo sem autorização',
            'Interferir na operação ou segurança do aplicativo',
            'Contornar medidas de controle de acesso ao conteúdo premium',
            'Usar nome, @ ou foto ofensivos, discriminatórios, sexuais ou que se passem por outra pessoa',
            'Assediar, intimidar ou enviar pedidos, cutucadas ou convites repetidos a quem não quer interagir',
          ]} />
          <p style={{ marginTop: 18, marginBottom: 10, fontWeight: 700 }}>Interação entre usuários</p>
          <p style={{ marginBottom: 14 }}>No Queizy você pode encontrar outros alunos pelo nome ou @, virar amigo de estudo, cutucar com mensagens prontas, dar parabéns por conquistas e criar competições. Temos tolerância zero com conteúdo ofensivo e com usuários abusivos:</p>
          <List items={[
            'Você pode bloquear qualquer usuário a qualquer momento: ele deixa de te encontrar, de te mandar pedidos, cutucadas, parabéns e convites',
            'Você pode denunciar um usuário no próprio app; analisamos as denúncias em até 24 horas',
            'Removemos conteúdo impróprio e suspendemos ou excluímos contas que violem estes termos, sem aviso prévio',
            'As mensagens entre usuários são apenas as prontas do app: não há texto livre entre alunos',
            'Você pode sair da busca em Perfil → Preferências → Aparecer na busca',
          ]} />
        </Section>

        <Section title="6. Conteúdo Gerado por IA e Consentimento">
          <p style={{ marginBottom: 14 }}>O Queizy usa serviços de Inteligência Artificial de terceiros para gerar respostas, sintetizar voz e avaliar pronúncia. Ao utilizar o aplicativo pela primeira vez, você consente explicitamente com o envio de dados a esses serviços, conforme detalhado na nossa <a href="/privacidade" style={{ color: '#6B4BFF' }}>Política de Privacidade</a>.</p>
          <List items={[
            'O conteúdo gerado pela IA é para fins educacionais e pode conter imprecisões',
            'As respostas não substituem instrução profissional de idiomas',
            'Não nos responsabilizamos por decisões tomadas com base exclusivamente na IA',
            'Conversas e interações de voz são processadas pelos serviços de IA descritos acima e descartadas conforme suas políticas de retenção',
            'O Queizy pode informar que determinado conteúdo foi gerado por IA; isso é parte normal do serviço',
          ]} />
        </Section>

        <Section title="7. Propriedade Intelectual">
          <p>Todo o conteúdo do aplicativo — textos, imagens, áudios, algoritmos e software — é de propriedade da <strong>Hub Academy</strong> ou licenciado por terceiros, protegido por leis de direitos autorais.</p>
          <p style={{ marginTop: 12 }}>Concedemos a você uma licença <strong>limitada, não exclusiva, intransferível e revogável</strong> para uso pessoal e não comercial.</p>
          <p style={{ marginTop: 12 }}>Os flashcards e conteúdo criados por você pertencem a você. Ao criá-los, você nos concede licença para armazená-los e exibi-los na sua conta.</p>
        </Section>

        <Section title="8. Limitação de Responsabilidade">
          <List items={[
            'O app é fornecido "no estado em que se encontra" (as is), sem garantias de qualquer tipo',
            'Não nos responsabilizamos por danos indiretos, incidentais ou consequentes',
            'Nossa responsabilidade total não excederá o valor pago por você nos últimos 12 meses',
            'Não garantimos disponibilidade ininterrupta do serviço',
          ]} />
        </Section>

        <Section title="9. Lei Aplicável e Foro">
          <p>Estes Termos são regidos pela <strong>legislação brasileira</strong>. Quaisquer disputas serão submetidas ao foro da <strong>Comarca de São Paulo, SP, Brasil</strong>, ressalvadas as exceções previstas em lei (incluindo o Código de Defesa do Consumidor).</p>
        </Section>

        <Section title="10. Contato">
          <ContactCard label="Hub Academy — Suporte" email="contato@queizy.com" />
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
          gridTemplateColumns: '160px 1fr',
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
