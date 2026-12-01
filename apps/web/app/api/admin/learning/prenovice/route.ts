// /api/admin/learning/prenovice?days=30 — Primeiros passos x grupo de controle (lib/prenovice-metrics).
// Nível Professor e acima. Sem dados financeiros além de "tem plano" (sim/não), em porcentagem.
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/admin-auth';
import { prenoviceReport } from '@/lib/prenovice-metrics';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const admin = await requireAdmin(req, 'learning');
  if (admin instanceof NextResponse) return admin;
  const days = Math.min(120, Math.max(7, Number(req.nextUrl.searchParams.get('days')) || 30));
  try {
    return NextResponse.json(await prenoviceReport(days));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'erro' }, { status: 500 });
  }
}
