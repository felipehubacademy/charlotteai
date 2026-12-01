// /api/cron/campaigns — envios de campanha agendados (lib/campaign-sends). Vercel Cron a cada 5 min.
// Só dispara o que foi aprovado no /admin; o teste para o Felipe sai sozinho no horário do teste.
import { NextRequest, NextResponse } from 'next/server';
import { runCampaignSends } from '@/lib/campaign-sends';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function authorized(req: NextRequest): boolean {
  const bearer = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  const crons = [process.env.CRON_SECRET_TOKEN, process.env.CRON_SECRET].filter(Boolean);
  const admin = process.env.ADMIN_SECRET;
  return (!!bearer && crons.includes(bearer)) || (!!admin && req.headers.get('x-admin-secret') === admin);
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, log: await runCampaignSends() });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
export const POST = GET;
