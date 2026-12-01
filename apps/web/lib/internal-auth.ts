// lib/internal-auth.ts — chamada servidor a servidor dos crons (Authorization: Bearer CRON_SECRET_TOKEN ou CRON_SECRET).
// Usado pelo agendador de campanhas (lib/campaign-sends) para chamar o release-broadcast e o bounces, que de resto
// só aceitam o login pessoal do /admin. Aprovar um envio continua exigindo login de administrador.
import type { NextRequest } from 'next/server';

const cronSecrets = () => [process.env.CRON_SECRET_TOKEN, process.env.CRON_SECRET].filter((s): s is string => !!s);

export function isInternalCron(req: NextRequest): boolean {
  const auth = req.headers.get('authorization') ?? '';
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  return !!bearer && cronSecrets().includes(bearer);
}

/** Cabeçalho para o servidor chamar as próprias rotas internas. */
export function internalAuthHeader(): Record<string, string> {
  const s = cronSecrets()[0];
  if (!s) throw new Error('CRON_SECRET_TOKEN/CRON_SECRET ausente');
  return { Authorization: `Bearer ${s}` };
}
