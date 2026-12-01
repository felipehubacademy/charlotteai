#!/usr/bin/env node
/**
 * generate-ls-audio.mjs
 *
 * Pre-gera audio para todas as LSPhrase do Curriculum v2 que ainda nao tem
 * entrada em audio-manifest.json e sobe pro bucket curriculum-audio no Supabase Storage.
 *   Charlotte (novice/inter/advanced): OpenAI TTS coral/flac.
 *   Igorfina: voz dele (ou da imitação da unidade) pela rota do app /api/tts (ElevenLabs, mp3),
 *   com chave própria no manifest (personagem + imitação + texto; ver audioKey).
 *
 * Workflow:
 *   1. Rode compile-curriculum-v2.mjs antes (gera JSONs)
 *   2. Rode este script
 *   3. Rode compile-curriculum-v2.mjs DE NOVO (vai stampar audio_url no JSON)
 *   4. Commit dos JSONs + audio-manifest.json atualizados
 *
 * Envs necessarias (carregue do .env.local do apps/web):
 *   OPENAI_API_KEY
 *   NEXT_PUBLIC_SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *
 * Usage:
 *   node apps/mobile/scripts/generate-ls-audio.mjs
 *   node apps/mobile/scripts/generate-ls-audio.mjs --only=novice/M01
 *   node apps/mobile/scripts/generate-ls-audio.mjs --dry-run
 *   node apps/mobile/scripts/generate-ls-audio.mjs --force      (regera tudo)
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../../..');
const OUT  = path.join(REPO, 'apps/mobile/data/curriculum-v2');
const MANIFEST_PATH = path.join(OUT, 'audio-manifest.json');

const args    = process.argv.slice(2);
const ONLY    = (args.find(a => a.startsWith('--only=')) || '').slice(7);
const DRY     = args.includes('--dry-run');
const FORCE   = args.includes('--force');

const BUCKET  = 'curriculum-audio';
const PREFIX  = 'ls';           // bucket path prefix
const VOICE   = 'coral';        // Identidade da Charlotte — NUNCA mudar.
const FORMAT  = 'flac';
const MODEL   = 'gpt-4o-mini-tts';

// Per-level tuning. Mesma voz (coral) em todos por identidade da Charlotte.
// Speed/instructions diferenciam pra dar prosodia adequada ao nivel CEFR.
//   - Novice (A1/A2): leitura padrao 1.0, sem instructions — chunks curtos
//     funcionam bem com a leitura natural do gpt-4o-mini-tts.
//   - Inter (B1/B2): pace natural, stress em content words, reducoes em
//     function words. Questoes sobem, statements descem.
//   - Advanced (C1/C2): native-paced (1.05x), connected speech, weak forms,
//     carga emocional por sentenca.
// Nota: gpt-4o-mini-tts prioriza `instructions` sobre `speed`. Speed param
// e ignorado ou tem efeito sutil quando instructions esta presente. Por isso
// a regulagem de pace fica DENTRO do instructions (mais confiavel).
const PER_LEVEL = {
  novice: {
    instructions: null,
  },
  inter: {
    instructions:
      'Speak at a natural conversational pace — not slow, not rushed. ' +
      'Friendly and engaging tone. Use realistic stress on content ' +
      'words (verbs, nouns) and slight reductions on function words ' +
      '(to, for, of, have). Questions rise naturally; statements have ' +
      'clear falling intonation. Avoid exaggerated slowness or news-anchor delivery.',
  },
  advanced: {
    instructions:
      'Speak NOTICEABLY faster than a standard reading — at the brisk ' +
      'pace of a native speaker in casual conversation. Use full natural ' +
      'prosody: connected speech (gonna/wanna/shoulda where appropriate), ' +
      'weak forms on auxiliaries, and clause-boundary pauses. Convey the ' +
      'emotional register of each sentence — wishes feel wistful, ' +
      'hypotheticals sound thoughtful, emphatic structures get vocal ' +
      'emphasis. Maintain warmth — this is a coach, not a newsreader. ' +
      'The student should feel they are listening to a fluent friend.',
  },
};

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const SUPABASE_URL   = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY   = process.env.SUPABASE_SERVICE_ROLE_KEY;

function ttsHash(text) {
  return crypto.createHash('sha1').update(text.trim().toLowerCase()).digest('hex').slice(0, 16);
}

// Mesma regra de compile-curriculum-v2.mjs (audioKey).
function impressionOf(unit) {
  return unit?.roleplay?.persona_outfit?.match(/^igorfina_(president|hoops)$/)?.[1] ?? null;
}
function audioKey(level, unit, text) {
  if (level !== 'igorfina') return ttsHash(text);
  return ttsHash(`igorfina|${impressionOf(unit) ?? 'base'}|${text}`);
}

const API_BASE = process.env.API_BASE_URL || 'https://queizy.com';

function collectPhrases() {
  const out = [];
  const levels = ['novice', 'inter', 'advanced', 'igorfina', 'prenovice']; // prenovice = Primeiros passos (voz da Charlotte)
  for (const level of levels) {
    const dir = path.join(OUT, level);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.json'))) {
      if (ONLY && !`${level}/${file.replace('.json', '')}`.includes(ONLY)) continue;
      const mod = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      for (const unit of mod.units) {
        for (const phrase of unit.listening_speaking ?? []) {
          out.push({
            level, moduleId: mod.id, unitId: unit.id,
            text: phrase.text, hash: audioKey(level, unit, phrase.text), impression: impressionOf(unit),
          });
        }
      }
    }
  }
  return out;
}

async function ttsOpenAI(text, level) {
  const cfg = PER_LEVEL[level] ?? PER_LEVEL.novice;
  const body = { model: MODEL, input: text, voice: VOICE, response_format: FORMAT };
  if (cfg.instructions) body.instructions = cfg.instructions;
  const res = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${OPENAI_API_KEY}`,
      'Content-Type':  'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`OpenAI TTS ${res.status}: ${await res.text()}`);
  return Buffer.from(await res.arrayBuffer());
}

// Voz do personagem pela rota do app: mesma voz e mesmos ajustes que o aluno ouve.
async function ttsCharacter(text, impression) {
  const res = await fetch(`${API_BASE}/api/tts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, source: 'pregen', character: 'igorfina', ...(impression ? { impression } : {}) }),
  });
  if (!res.ok) throw new Error(`/api/tts ${res.status}: ${await res.text()}`);
  const data = await res.json();
  if (!data.audio) throw new Error('/api/tts sem audio');
  return Buffer.from(data.audio, 'base64');
}

async function uploadSupabase(level, filename, buffer, mime = `audio/${FORMAT}`) {
  const path = `${PREFIX}/${level}/${filename}`;
  const url  = `${SUPABASE_URL}/storage/v1/object/${BUCKET}/${path}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${SUPABASE_KEY}`,
      'Content-Type':  mime,
      'x-upsert':      'true',
    },
    body: buffer,
  });
  if (!res.ok) throw new Error(`Supabase upload ${res.status}: ${await res.text()}`);
  return `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${path}`;
}

function loadManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) return {};
  return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
}

function saveManifest(m) {
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(m, null, 2) + '\n');
}

async function main() {
  if (!OPENAI_API_KEY || !SUPABASE_URL || !SUPABASE_KEY) {
    console.error('ERRO: defina OPENAI_API_KEY, NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY');
    process.exit(1);
  }

  const phrases  = collectPhrases();
  const manifest = loadManifest();
  const seen     = new Set();
  const missing  = phrases.filter(p => {
    if (seen.has(p.hash)) return false;   // dedup
    seen.add(p.hash);
    return FORCE || !manifest[p.hash];
  });

  console.log(`Total LS phrases: ${phrases.length} (deduped: ${seen.size})`);
  console.log(`Missing audio: ${missing.length}`);
  if (DRY) {
    missing.slice(0, 20).forEach(p => console.log(`  ${p.level}/${p.moduleId}/${p.unitId} :: "${p.text}"`));
    if (missing.length > 20) console.log(`  ... +${missing.length - 20} mais`);
    return;
  }
  if (missing.length === 0) {
    console.log('Nada a gerar.');
    return;
  }

  // Custo aproximado pra ciencia
  const totalChars = missing.reduce((s, p) => s + p.text.length, 0);
  console.log(`Custo estimado OpenAI TTS: ~$${((totalChars / 1000) * 0.015).toFixed(3)} (${totalChars} chars)`);

  let i = 0;
  for (const p of missing) {
    i++;
    try {
      const isChar   = p.level === 'igorfina';
      const buf      = isChar ? await ttsCharacter(p.text, p.impression) : await ttsOpenAI(p.text, p.level);
      const filename = `${p.hash}.${isChar ? 'mp3' : FORMAT}`;
      const url      = await uploadSupabase(p.level, filename, buf, isChar ? 'audio/mpeg' : `audio/${FORMAT}`);
      manifest[p.hash] = url;
      saveManifest(manifest);  // salva incremental — seguro pra crash mid-run
      console.log(`OK  [${i}/${missing.length}] ${p.level}/${p.moduleId}/${p.unitId} "${p.text.slice(0, 40)}" -> ${filename}`);
    } catch (e) {
      console.error(`ERR [${i}/${missing.length}] "${p.text.slice(0, 40)}": ${e.message}`);
    }
  }

  console.log(`\nFeito. Agora rode: node apps/mobile/scripts/compile-curriculum-v2.mjs`);
}

main().catch(e => { console.error(e); process.exit(1); });
