// /api/admin/campaign-sends — agenda das campanhas (lib/campaign-sends).
// GET: lista com status, teste e aprovação. POST { id, action }:
//   approve  libera o envio no horário (só login de administrador, não a senha mestra que o cron usa)
//   revoke   tira a aprovação (antes de começar)
//   test     manda o teste agora, só para a conta do Felipe
//   audience conta o público de agora (dryRun do release-broadcast)
import { NextRequest, NextResponse } from 'next/server';
import { getAdmin, can } from '@/lib/admin-auth';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { sendCampaignTest } from '@/lib/campaign-sends';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  const admin = await getAdmin(req);
  if (!admin || !can(admin.role, 'notifications')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { data, error } = await getSupabaseAdmin().from('campaign_sends').select('*').order('send_at');
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ sends: data ?? [] });
}

export async function POST(req: NextRequest) {
  const admin = await getAdmin(req);
  if (!admin || !can(admin.role, 'notifications')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const id = typeof body?.id === 'string' ? body.id : '';
  const supabase = getSupabaseAdmin();
  const { data: row } = await supabase.from('campaign_sends').select('*').eq('id', id).maybeSingle();
  const r = row as { id: string; channels: string[]; status: string; approved_at: string | null } | null;
  if (!r) return NextResponse.json({ error: 'envio não encontrado' }, { status: 404 });

  if (body?.action === 'approve' || body?.action === 'revoke') {
    // Aprovar dispara um envio em massa: exige login pessoal de administrador.
    if (admin.legacy || admin.role !== 'admin') return NextResponse.json({ error: 'Só um administrador, com o próprio login, aprova envios.' }, { status: 403 });
    if (r.status !== 'scheduled') return NextResponse.json({ error: `Este envio já está "${r.status}".` }, { status: 409 });
    const patch = body.action === 'approve'
      ? { approved_at: new Date().toISOString(), approved_by: admin.email ?? admin.name ?? 'admin' }
      : { approved_at: null, approved_by: null };
    const { error } = await supabase.from('campaign_sends').update(patch as never).eq('id', id).eq('status', 'scheduled');
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, ...patch });
  }
  if (body?.action === 'test') {
    const t = await sendCampaignTest(r.id, r.channels);
    await supabase.from('campaign_sends').update({ test_result: { ...t, manual: true, at: new Date().toISOString() } } as never).eq('id', id);
    return NextResponse.json({ ok: true, test: t });
  }
  if (body?.action === 'audience') {
    const secret = process.env.ADMIN_SECRET;
    const resp = await fetch('https://queizy.com/api/admin/release-broadcast', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-admin-secret': secret ?? '' },
      body: JSON.stringify({ campaign: r.id, dryRun: true, channels: r.channels }),
    });
    return NextResponse.json(await resp.json().catch(() => ({ error: `HTTP ${resp.status}` })));
  }
  return NextResponse.json({ error: 'ação inválida' }, { status: 400 });
}
