// /api/cron/campaigns — envios de campanha agendados (lib/campaign-sends). Vercel Cron a cada 5 min.
// Só dispara o que foi aprovado no /admin; o teste para o Felipe sai sozinho no horário do teste.
import { NextRequest, NextResponse } from 'next/server';
import { runCampaignSends } from '@/lib/campaign-sends';
import { isInternalCron } from '@/lib/internal-auth';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;


export async function GET(req: NextRequest) {
  if (!isInternalCron(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, log: await runCampaignSends() });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
export const POST = GET;
