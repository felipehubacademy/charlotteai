'use client';
// Campanhas agendadas (tabela campaign_sends): cada envio sai sozinho no horário, mas só depois de "Aprovar".
// O teste para o Felipe sai sozinho 3 h antes; "Mandar teste agora" repete na hora.
import { useCallback, useEffect, useState } from 'react';

type Send = {
  id: string; label: string; channels: string[]; send_at: string; test_at: string;
  approved_at: string | null; approved_by: string | null; test_sent_at: string | null; test_result: any;
  started_at: string | null; finished_at: string | null; status: string; result: any;
};
const STATUS: Record<string, string> = {
  scheduled: 'Agendado', sending: 'Enviando', sent: 'Enviado', expired: 'Não saiu (sem aprovação)', cancelled: 'Cancelado', failed: 'Parou com erro',
};
const fmt = (iso: string | null) => iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';

export default function CampaignSends() {
  const [sends, setSends] = useState<Send[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    const r = await fetch('/api/admin/campaign-sends');
    if (r.ok) setSends((await r.json()).sends ?? []);
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!sends.length) return null;

  async function act(id: string, action: string, label: string) {
    if (action === 'approve' && !confirm(`Aprovar "${label}"? No horário, sai para todo o público, sem nova confirmação.`)) return;
    setBusy(`${id}:${action}`);
    try {
      const r = await fetch('/api/admin/campaign-sends', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, action }) });
      const j = await r.json();
      const text = !r.ok ? (j.error ?? `Erro ${r.status}`)
        : action === 'test' ? `Teste: push ${j.test?.push?.ok ? 'ok' : j.test?.push ? 'falhou' : '—'}, e-mail ${j.test?.email?.ok ? 'ok' : j.test?.email ? 'falhou' : '—'}`
        : action === 'audience' ? `Público agora: ${j.wouldPush ?? 0} pushes, ${j.wouldEmail ?? 0} e-mails`
        : 'Feito.';
      setMsg(m => ({ ...m, [id]: text }));
      await load();
    } finally { setBusy(null); }
  }

  return (
    <div className="adm-panel" style={{ marginBottom: 16 }}>
      <div className="adm-panel-hdr">
        <span className="adm-panel-title">Campanhas agendadas</span>
        <span className="adm-panel-sub">saem sozinhas no horário, só depois de aprovadas</span>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="adm-table">
          <thead><tr><th>Envio</th><th>Horário</th><th>Canais</th><th>Teste</th><th>Aprovação</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {sends.map(s => {
              const email = s.result?.first?.email, push = s.result?.first?.push;
              return (
                <tr key={s.id}>
                  <td style={{ minWidth: 220 }}>{s.label}{msg[s.id] && <div style={{ fontSize: 12, color: 'var(--t2)', marginTop: 4 }}>{msg[s.id]}</div>}</td>
                  <td>{fmt(s.send_at)}</td>
                  <td>{s.channels.map(c => c === 'push' ? 'push' : 'e-mail').join(' + ')}</td>
                  <td>{s.test_sent_at ? `enviado ${fmt(s.test_sent_at)}` : `sai ${fmt(s.test_at)}`}</td>
                  <td>{s.approved_at ? `aprovado ${fmt(s.approved_at)}` : 'falta aprovar'}</td>
                  <td>
                    {STATUS[s.status] ?? s.status}
                    {(push || email) && <div style={{ fontSize: 12, color: 'var(--t2)' }}>{push ? `push ${push.sent}/${push.targeted}` : ''}{email ? ` · e-mail ${email.sent} (faltam ${email.remaining})` : ''}</div>}
                  </td>
                  <td style={{ whiteSpace: 'nowrap', display: 'flex', gap: 6 }}>
                    <button className="adm-btn-sm ghost" disabled={!!busy} onClick={() => act(s.id, 'test', s.label)}>Mandar teste agora</button>
                    <button className="adm-btn-sm ghost" disabled={!!busy} onClick={() => act(s.id, 'audience', s.label)}>Ver público</button>
                    {s.status === 'scheduled' && (s.approved_at
                      ? <button className="adm-btn-sm ghost" disabled={!!busy} onClick={() => act(s.id, 'revoke', s.label)}>Tirar aprovação</button>
                      : <button className="adm-btn-sm" disabled={!!busy} onClick={() => act(s.id, 'approve', s.label)}>Aprovar</button>)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
