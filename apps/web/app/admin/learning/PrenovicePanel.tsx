'use client';
// Primeiros passos (Pré-Novice) x grupo de controle: respostas do onboarding, retenção, plano, conclusão por
// unidade, erro de primeira por passo, revisão dos dias 3 e 5, falas que o microfone reprovou e erro no N01.
// Cálculo em lib/prenovice-metrics.ts.
import { useEffect, useState } from 'react';
import type { PrenoviceReport, GroupStats } from '@/lib/prenovice-metrics';
import { accColor } from './labels';

const ANSWER_LABEL: Record<string, string> = {
  nada: 'Nada', algumas: 'Sei umas palavras', conversa: 'Já converso um pouco', nao_sei: 'Não sei dizer',
};
const GROUP_LABEL: Record<GroupStats['group'], string> = {
  prenovice: 'Primeiros passos', control: 'Controle (N01)', other_zero: 'Outros do zero',
};
const fmt = (v: number | null) => (v === null ? '—' : `${v}%`);

export default function PrenovicePanel() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<PrenoviceReport | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setData(null); setError('');
    fetch(`/api/admin/learning/prenovice?days=${days}`)
      .then(async r => { if (!r.ok) throw new Error(`Erro ${r.status}`); setData(await r.json()); })
      .catch(e => setError(e instanceof Error ? e.message : 'Erro'));
  }, [days]);
  const totalAnswers = data ? Object.values(data.answers).reduce((a, b) => a + b, 0) : 0;

  return (
    <div className="adm-panel col-12">
      <div className="adm-panel-hdr">
        <div className="adm-panel-title">Primeiros passos <span className="adm-panel-sub">· comparado com o grupo de controle</span></div>
        <div style={{ display: 'flex', gap: 6 }}>
          {[30, 60, 120].map(d => (
            <button key={d} className={`adm-chip${days === d ? ' active' : ''}`} onClick={() => setDays(d)}>{d} dias</button>
          ))}
        </div>
      </div>
      <div className="adm-panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        {error && <div className="adm-alert crit">{error}</div>}
        {!data && !error && <div style={{ color: 'var(--t3)', fontSize: 13 }}>Carregando…</div>}
        {data && (
          <>
            <div style={{ fontSize: 13, color: 'var(--t2)' }}>
              <b>&quot;Quanto inglês você já sabe?&quot;</b> · {totalAnswers} resposta(s):{' '}
              {Object.entries(ANSWER_LABEL).map(([k, l]) => `${l} ${data.answers[k] ?? 0}`).join(' · ')}
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table className="adm-table">
                <thead><tr>
                  <th>Grupo</th><th style={{ textAlign: 'right' }}>Alunos</th>
                  <th style={{ textAlign: 'right' }}>Dia 1</th><th style={{ textAlign: 'right' }}>Dia 3</th><th style={{ textAlign: 'right' }}>Dia 7</th>
                  <th style={{ textAlign: 'right' }}>Com plano</th><th style={{ textAlign: 'right' }}>Erro de 1ª no N01</th>
                </tr></thead>
                <tbody>
                  {data.groups.map(g => (
                    <tr key={g.group}>
                      <td style={{ fontWeight: 600 }}>{GROUP_LABEL[g.group]}</td>
                      <td className="num" style={{ textAlign: 'right' }}>{g.users}</td>
                      <td className="num" style={{ textAlign: 'right' }} title={`${g.retention.base.d1} conta(s) com idade`}>{fmt(g.retention.d1)}</td>
                      <td className="num" style={{ textAlign: 'right' }} title={`${g.retention.base.d3} conta(s) com idade`}>{fmt(g.retention.d3)}</td>
                      <td className="num" style={{ textAlign: 'right' }} title={`${g.retention.base.d7} conta(s) com idade`}>{fmt(g.retention.d7)}</td>
                      <td className="num" style={{ textAlign: 'right' }}>{fmt(g.withPlan)}</td>
                      <td className="num" style={{ textAlign: 'right', color: g.n01FirstTryError === null ? undefined : accColor(100 - g.n01FirstTryError) }}>
                        {fmt(g.n01FirstTryError)} <span style={{ color: 'var(--t3)', fontSize: 11 }}>({g.n01Answers})</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ fontSize: 11.5, color: 'var(--t3)', marginTop: 6 }}>
                Retenção = praticou no dia N depois do cadastro (só contas com pelo menos N + 1 dias). O controle são 15% de quem respondeu &quot;Nada&quot;.
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 18 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>Conclusão por unidade (alunos)</div>
                <table className="adm-table">
                  <thead><tr><th>Unidade</th><th style={{ textAlign: 'right' }}>Aula</th><th style={{ textAlign: 'right' }}>Palavras</th><th style={{ textAlign: 'right' }}>L&amp;S</th></tr></thead>
                  <tbody>
                    {data.units.length === 0 && <tr><td colSpan={4} style={{ color: 'var(--t3)' }}>Nenhuma unidade concluída ainda.</td></tr>}
                    {data.units.map(u => (
                      <tr key={u.unit}><td>{u.unit}</td><td className="num" style={{ textAlign: 'right' }}>{u.aula}</td>
                        <td className="num" style={{ textAlign: 'right' }}>{u.palavras}</td><td className="num" style={{ textAlign: 'right' }}>{u.ls || '—'}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>Passos com mais erro de primeira</div>
                <table className="adm-table">
                  <thead><tr><th>Passo</th><th style={{ textAlign: 'right' }}>Respostas</th><th style={{ textAlign: 'right' }}>Erro de 1ª</th></tr></thead>
                  <tbody>
                    {data.hardestSteps.length === 0 && <tr><td colSpan={3} style={{ color: 'var(--t3)' }}>Ainda sem respostas suficientes.</td></tr>}
                    {data.hardestSteps.map(s => (
                      <tr key={`${s.unit}${s.step}`}><td>{s.unit} · passo {s.step}</td><td className="num" style={{ textAlign: 'right' }}>{s.answers}</td>
                        <td className="num" style={{ textAlign: 'right', fontWeight: 700, color: accColor(100 - s.firstTryError) }}>{s.firstTryError}%</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div style={{ fontSize: 13, color: 'var(--t2)', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div>
                <b>O que o aluno lembra:</b>{' '}
                {data.review.map(r => `revisão do ${r.unit === 'PN03' ? 'dia 3' : 'dia 5'} (${r.unit}): ${fmt(r.accuracy)} de acerto de primeira em ${r.answers} resposta(s)`).join(' · ')}
              </div>
              <div>
                <b>Falas:</b> {data.speech.attempts} tentativa(s) · {data.speech.fails} reprovada(s) pelo microfone · {data.speech.failsLaterPassed} delas o aluno acertou logo depois (prováveis falas certas reprovadas)
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
