// lib/levelCheck.ts — áudio das perguntas rápidas dos Primeiros passos ("Não sei dizer" no onboarding e
// o mini-teste "Já sei isso"). A frase é gerada uma vez pelo servidor e fica guardada no aparelho.
import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system/legacy';

const API_BASE_URL = (Constants.expoConfig?.extra?.apiBaseUrl as string) ?? 'https://charlotte.hubacademybr.com';

// Uma geração por frase, mesmo que a tela peça de novo enquanto o áudio ainda está chegando.
const inflight = new Map<string, Promise<string | null>>();
export function levelCheckAudio(text: string): Promise<string | null> {
  const hit = inflight.get(text);
  if (hit) return hit;
  const p = generate(text).then(uri => { if (!uri) inflight.delete(text); return uri; });
  inflight.set(text, p);
  return p;
}

async function generate(text: string): Promise<string | null> {
  try {
    const uri = `${FileSystem.cacheDirectory}levelcheck_${text.replace(/[^a-z]/gi, '_').toLowerCase()}.mp3`;
    const info = await FileSystem.getInfoAsync(uri);
    if (info.exists) return uri;
    const res = await fetch(`${API_BASE_URL}/api/tts`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, source: 'welcome' }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.audio) return null;
    await FileSystem.writeAsStringAsync(uri, data.audio, { encoding: 'base64' as any });
    return uri;
  } catch { return null; }
}

/** Mini-teste "Já sei isso" (PN01 a PN05). Acertou 4 ou mais: o Novice abre na hora. */
export const JA_SEI_QUESTIONS = [
  { audio: 'Bye!',                options: ['Tchau!', 'Oi!', 'Sim!'],                                     answer: 'Tchau!' },
  { audio: "You're welcome!",     options: ['De nada!', 'Com licença!', 'Desculpa!'],                     answer: 'De nada!' },
  { audio: 'Nice to meet you.',   options: ['Prazer em te conhecer.', 'Qual é o seu nome?', 'E você?'],   answer: 'Prazer em te conhecer.' },
  { audio: "I don't understand.", options: ['Não entendi.', 'Não sei.', 'Devagar, por favor.'],           answer: 'Não entendi.' },
  { audio: "I'm tired.",          options: ['Estou cansado.', 'Estou feliz.', 'Estou ótimo.'],            answer: 'Estou cansado.' },
];
export const JA_SEI_PASS = 4;
