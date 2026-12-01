// /api/email/c — clique no botão dos e-mails de campanha: grava (lib/email-tracking) e leva ao destino da campanha.
// O destino vem da lista do servidor, nunca da URL.
import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { verifyTrack, TRACKED_CAMPAIGNS } from '@/lib/email-tracking';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const u = sp.get('u') ?? '', c = sp.get('c') ?? '', s = sp.get('s') ?? '';
  const dest = TRACKED_CAMPAIGNS[c] ?? 'https://queizy.com/assinar';
  if (TRACKED_CAMPAIGNS[c] && verifyTrack(u, c, s)) {
    try { await getSupabaseAdmin().from('email_events').insert({ user_id: u, campaign: c, kind: 'click' } as never); }
    catch (e) { console.warn('[email/c]', e); }
  }
  return NextResponse.redirect(dest, 302);
}
