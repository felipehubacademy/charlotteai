export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * app/api/admin/bounces/route.ts
 * Le os NDRs (falha de entrega) recentes da caixa da Charlotte via Microsoft
 * Graph, cruza com os emails dos nossos usuarios e (opcional) marca
 * email_bounced=true pra nao reenviar. Higiene de lista.
 *
 * POST { since?: ISO, apply?: boolean }
 *   since  -> janela de leitura (default: ultimas 3h)
 *   apply  -> se true, marca os usuarios casados como email_bounced
 */
import { NextRequest, NextResponse } from 'next/server';
import { getAdmin, can } from '@/lib/admin-auth';
import { isInternalCron } from '@/lib/internal-auth';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { listBounceRecipients } from '@/lib/microsoft-graph-email-service';
import { readAll, writeIn } from '@/lib/db-batch';

// Login próprio (Bearer) com papel que acessa 'notifications', ou a senha mestra antiga.
async function checkAuth(req: NextRequest) {
  // Agendador de campanhas (cron): chamada servidor a servidor. O envio real segue exigindo confirm:true.
  if (isInternalCron(req)) return true;
  const admin = await getAdmin(req);
  return !!admin && can(admin.role, 'notifications');
}

export async function POST(req: NextRequest) {
  if (!(await checkAuth(req))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: any = {};
  try { body = await req.json(); } catch {}

  // Identifica QUAL app do Azure esta em uso (pra conceder Mail.Read no certo).
  // client id e tenant id sao identificadores publicos (nao sao segredo).
  if (body?.whoami === true) {
    return NextResponse.json({
      azureClientId: process.env.AZURE_CLIENT_ID ?? null,
      azureTenantId: process.env.AZURE_TENANT_ID ?? null,
      sender: 'charlotte@hubacademybr.com',
    });
  }

  const apply: boolean = body?.apply === true;
  const since: string = body?.since || new Date(Date.now() - 3 * 3600 * 1000).toISOString();

  let scan;
  try {
    scan = await listBounceRecipients(since);
  } catch (e) {
    return NextResponse.json({ error: `Falha ao ler a caixa (Mail.Read?): ${e instanceof Error ? e.message : String(e)}` }, { status: 502 });
  }
  const bounceSet = new Set(scan.emails);

  const supabase = getSupabaseAdmin();
  // Todos os alunos, em páginas: a leitura para em 1.000 linhas e quem estava depois disso nunca era marcado.
  let data: { id: string; email: string | null; email_bounced: boolean }[];
  try {
    data = await readAll('alunos', () => supabase.from('charlotte_users').select('id, email, email_bounced').order('id'));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }

  const matched = (data ?? []).filter(
    (u: any) => u.email && bounceSet.has(String(u.email).toLowerCase()),
  ) as { id: string; email: string; email_bounced: boolean }[];

  let applied = 0;
  if (apply && matched.length) {
    const ids = matched.map(u => u.id);
    try {
      await writeIn('marcar e-mail que voltou', ids, chunk => supabase
        .from('charlotte_users').update({ email_bounced: true }).in('id', chunk));
    } catch (e) {
      return NextResponse.json({ error: `Falha ao marcar: ${e instanceof Error ? e.message : String(e)}` }, { status: 500 });
    }
    applied = ids.length;
  }

  return NextResponse.json({
    ok: true,
    since,
    scannedMessages: scan.scanned,
    bounceEmailsFound: scan.emails.length,
    matchedUsers: matched.length,
    matchedEmails: matched.map(u => u.email),
    applied,
  });
}
