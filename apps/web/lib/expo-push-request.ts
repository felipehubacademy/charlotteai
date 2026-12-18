// Pedido de um lote de pushes ao Expo: novas tentativas e registro de cada uma.
// Separado de expo-notification-service para poder ser testado sem banco.

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

// Repetir um lote só é seguro quando o Expo com certeza não processou o pedido: 429 (recusado por limite)
// ou conexão que nem abriu. Erro 5xx, tempo esgotado e conexão caída no meio podem vir depois de o Expo já
// ter aceitado o lote, e repetir manda o push em dobro para até 100 alunos (suspeita de 18/12: lotes cheios
// levavam de 13 a 18 s, o tempo das esperas entre as tentativas). Nesses casos o lote fica como falho e a
// gestão recebe o alerta.
const RESEND_SAFE_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);
export function safeToResend(e: unknown): boolean {
  if (e instanceof Error && e.message === 'HTTP 429') return true;
  const code = (e as any)?.cause?.code ?? (e as any)?.code;
  return typeof code === 'string' && RESEND_SAFE_CODES.has(code);
}

/**
 * Manda um lote e devolve a resposta do Expo. `waits` são as esperas antes de cada tentativa.
 * Cada tentativa vira uma linha no log, com resposta e duração: "[Expo] lote daily_reminder ...".
 */
export async function postExpoBatch(
  body: unknown[],
  opts: { label: string; waits: number[]; sleep?: (ms: number) => Promise<void> },
): Promise<{ result: any; httpStatus: number }> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  for (const [n, waitMs] of opts.waits.entries()) {
    if (waitMs) await sleep(waitMs);
    const t0 = Date.now();
    const line = (outcome: string) =>
      `[Expo] lote ${opts.label}: ${body.length} mensagens, tentativa ${n + 1}/${opts.waits.length}, ${outcome}, ${Date.now() - t0} ms`;
    try {
      const response = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      });
      if (response.status === 429 || response.status >= 500) {
        const text = await response.text().catch(() => '');
        console.warn(`${line(`HTTP ${response.status}`)} ${text.replace(/\s+/g, ' ').slice(0, 200)}`);
        throw Object.assign(new Error(`HTTP ${response.status}`), { logged: true });
      }
      const result = await response.json();
      console.log(line(`HTTP ${response.status}`));
      return { result, httpStatus: response.status };
    } catch (e) {
      if (!(e as any)?.logged) {
        const code = (e as any)?.cause?.code;
        console.warn(line(`erro ${e instanceof Error ? e.message : String(e)}${code ? ` (${code})` : ''}`));
      }
      if (n === opts.waits.length - 1 || !safeToResend(e)) throw e;
    }
  }
  throw new Error('nenhuma tentativa');
}
