// lib/levelCheck.ts — áudio das perguntas rápidas dos Primeiros passos ("Não sei dizer" no onboarding e
// o mini-teste "Já sei isso"). A frase é gerada uma vez pelo servidor e fica guardada no aparelho.
import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system/legacy';
import { systemIsPt } from '@/lib/systemLang';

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

/** Mini-teste "Já sei isso" (PN01 a PN05). Acertou 4 ou mais: o Novice abre na hora.
 *  As alternativas seguem o idioma do aparelho (o áudio é sempre em inglês). A 1ª alternativa é a certa. */
const JA_SEI_RAW = [
  { audio: 'Bye!',                pt: ['Tchau!', 'Oi!', 'Sim!'],                                   en: ['Goodbye', 'Hello', 'Yes'] },
  { audio: "You're welcome!",     pt: ['De nada!', 'Com licença!', 'Desculpa!'],                   en: ['Answering a thank you', 'Asking to pass', 'Apologizing'] },
  { audio: 'Nice to meet you.',   pt: ['Prazer em te conhecer.', 'Qual é o seu nome?', 'E você?'], en: ['Greeting someone new', 'Asking a name', 'Returning a question'] },
  { audio: "I don't understand.", pt: ['Não entendi.', 'Não sei.', 'Devagar, por favor.'],         en: ['Saying you did not understand', 'Saying you do not know', 'Asking to slow down'] },
  { audio: "I'm tired.",          pt: ['Estou cansado.', 'Estou feliz.', 'Estou ótimo.'],          en: ['Feeling tired', 'Feeling happy', 'Feeling great'] },
];
export const JA_SEI_QUESTIONS = JA_SEI_RAW.map(q => {
  const options = systemIsPt ? q.pt : q.en;
  return { audio: q.audio, options, answer: options[0] };
});
export const JA_SEI_PASS = 4;
