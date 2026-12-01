// /api/email/o — pixel de abertura dos e-mails de campanha (lib/email-tracking). Sempre devolve a imagem.
import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { verifyTrack, TRACKED_CAMPAIGNS } from '@/lib/email-tracking';

export const dynamic = 'force-dynamic';

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const u = sp.get('u') ?? '', c = sp.get('c') ?? '', s = sp.get('s') ?? '';
  if (TRACKED_CAMPAIGNS[c] && verifyTrack(u, c, s)) {
    try { await getSupabaseAdmin().from('email_events').insert({ user_id: u, campaign: c, kind: 'open' } as never); }
    catch (e) { console.warn('[email/o]', e); }
  }
  return new NextResponse(new Uint8Array(GIF), {
    headers: { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store, no-cache, must-revalidate, private', 'Content-Length': String(GIF.length) },
  });
}
