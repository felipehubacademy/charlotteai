// lib/offlineGate.ts — modo offline leve (2.0.4): o que precisa do servidor avisa com clareza em vez de
// travar ou falhar calado. Sem internet funcionam só a Gramática da trilha e a revisão de vocabulário.
import { useEffect } from 'react';
import { appAlert } from '@/components/ui/AppAlert';
import { checkOnline } from '@/hooks/useNetworkStatus';
import { systemIsPt } from '@/lib/systemLang';
import { goBack } from '@/lib/goBack';

export function showNeedsInternet(onOk?: () => void): void {
  const isPt = systemIsPt;
  appAlert(
    isPt ? 'Precisa de internet' : 'Internet needed',
    isPt
      ? 'Esta atividade usa a voz e a correção da Charlotte, que precisam de conexão. Sem internet, você pode fazer a Gramática da trilha e revisar o vocabulário; o progresso é enviado quando a conexão voltar.'
      : "This activity uses Charlotte's voice and feedback, which need a connection. Offline, you can do the Grammar in your path and review your vocabulary; your progress is sent when you're back online.",
    [{ text: 'OK', onPress: onOk }],
  );
}

/** true = pode seguir. Sem internet, mostra o aviso e devolve false. */
export async function requireOnline(onBlocked?: () => void): Promise<boolean> {
  if (await checkOnline()) return true;
  showNeedsInternet(onBlocked);
  return false;
}

/** Tela que só funciona com internet: ao abrir sem conexão, avisa e volta. */
export function useRequireOnline(enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    requireOnline(() => goBack());
  }, [enabled]);
}
