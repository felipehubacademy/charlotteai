#!/usr/bin/env node
/**
 * compile-curriculum-v2.mjs
 *
 * Reads markdown modules from docs/curriculum/v2/<level>/M<NN>-<slug>.md
 * and emits typed JSON to apps/mobile/data/curriculum-v2/<level>/M<NN>.json,
 * plus a manifest at apps/mobile/data/curriculum-v2/manifest.json.
 *
 * Usage:
 *   node apps/mobile/scripts/compile-curriculum-v2.mjs
 *   node apps/mobile/scripts/compile-curriculum-v2.mjs --only=novice/M01
 *   node apps/mobile/scripts/compile-curriculum-v2.mjs --verbose
 *
 * The schema matches apps/mobile/lib/curriculum-v2/types.ts.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');

// Base URL do CDN pra audio scripted. Concatenado com o relative `audio:`
// path no markdown. Bucket eh public, sem auth.
const SCRIPTED_AUDIO_BASE_URL =
  'https://fnvjibzreepubageztoi.supabase.co/storage/v1/object/public/curriculum-audio/';

// Extrai o bloco YAML scripted: true do body de uma section role-play ou
// guided-chat. Retorna o objeto parsed + injeta full URLs em npc_lines[*].audio.
function parseScripted(body) {
  const re = /```yaml\s*\n([\s\S]*?)\n```/g;
  let m;
  while ((m = re.exec(body)) !== null) {
    const txt = m[1];
    if (!/scripted:\s*true/.test(txt)) continue;
    try {
      const parsed = yaml.load(txt);
      if (parsed?.scripted !== true) continue;
      // Injeta URL completa em cada npc_lines[*].audio (modo conversation)
      if (parsed.npc_lines && typeof parsed.npc_lines === 'object') {
        for (const k of Object.keys(parsed.npc_lines)) {
          const line = parsed.npc_lines[k];
          if (line?.audio && !/^https?:/i.test(line.audio)) {
            line.audio = SCRIPTED_AUDIO_BASE_URL + line.audio;
          }
        }
      }
      // Injeta URL completa em question.audio (modo simple_speak)
      if (parsed.question?.audio && !/^https?:/i.test(parsed.question.audio)) {
        parsed.question.audio = SCRIPTED_AUDIO_BASE_URL + parsed.question.audio;
      }
      return parsed;
    } catch (e) {
      console.warn(`  ⚠️  Bloco YAML scripted invalido: ${e.message}`);
    }
  }
  return undefined;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../../..');
const SRC  = path.join(REPO, 'docs/curriculum/v2');
const OUT  = path.join(REPO, 'apps/mobile/data/curriculum-v2');

const args     = process.argv.slice(2);
const ONLY     = (args.find(a => a.startsWith('--only=')) || '').slice(7);
const VERBOSE  = args.includes('--verbose');
// --level=igorfina: compila só essa trilha e mantém as outras como estão no manifest.
// ATENÇÃO: compilar tudo regrava os JSONs de Inter/Advanced a partir do markdown e apaga
// campos que só existem no JSON (ex.: label_pt/scenario_pt adicionados em 2026-10). Use --level.
const LEVEL    = (args.find(a => a.startsWith('--level=')) || '').slice(8);

main();

// ─── Top-level driver ─────────────────────────────────────────────

function main() {
  const files = collectFiles();
  const manifest = { level: {}, generated_at: new Date().toISOString() };
  if (LEVEL) {
    const prev = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8'));
    for (const [lv, mods] of Object.entries(prev.level ?? {})) if (lv !== LEVEL) manifest.level[lv] = mods;
  }
  const audioManifest = loadAudioManifest();
  let okCount = 0;

  for (const f of files) {
    if (ONLY && !f.relPath.includes(ONLY)) continue;
    if (LEVEL && f.level !== LEVEL) continue;
    try {
      const mod = parseModule(f.absPath);
      validate(mod, f.relPath);
      stampAudioUrls(mod, audioManifest);
      write(f, mod);
      manifest.level[f.level] ??= [];
      manifest.level[f.level].push({ id: mod.id, title: mod.title, file: `${f.level}/M${mod.id.slice(1)}.json` });
      console.log(
        `OK  ${f.relPath} -> ${mod.units.length} units, ` +
        `${countGrammar(mod)} grammar, ${countLS(mod)} LS phrases, ` +
        `${countObjectives(mod, 'roleplay')} role-play objs, ` +
        `${countObjectives(mod, 'guided_chat')} guided-chat objs`
      );
      okCount++;
    } catch (err) {
      console.error(`ERR ${f.relPath}: ${err.message}`);
      if (VERBOSE) console.error(err.stack);
      process.exit(1);
    }
  }

  if (okCount > 0 && !ONLY) {
    fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    writeLoaderRegistry(manifest);
  }
  console.log(`\nDone: ${okCount} module(s) compiled.`);
}

// Regera apps/mobile/lib/curriculum-v2/loader.ts com require() literais
// por modulo. Metro exige path literal, entao precisamos materializar a
// lista aqui ao inves de require dinamico.
function writeLoaderRegistry(manifest) {
  const loaderPath = path.join(REPO, 'apps/mobile/lib/curriculum-v2/loader.ts');
  const levelMap = { Novice: 'novice', Inter: 'inter', Advanced: 'advanced', Igorfina: 'igorfina', PreNovice: 'prenovice' };
  const blocks = Object.entries(levelMap).map(([level, dir]) => {
    const mods = (manifest.level[dir] ?? []).sort((a, b) => a.id.localeCompare(b.id));
    if (mods.length === 0) return `  ${level}: {},`;
    const lines = mods.map(m => `    ${m.id}: () => require('@/data/curriculum-v2/${m.file}') as Module,`).join('\n');
    return `  ${level}: {\n${lines}\n  },`;
  }).join('\n');

  const content = `// AUTO-GENERATED by scripts/compile-curriculum-v2.mjs — DO NOT EDIT MANUALLY.
// Regenerated on every \`node scripts/compile-curriculum-v2.mjs\` run based on
// compiled JSON files. To add a module: write the markdown, run compile, and
// this file picks it up automatically.

import type { Level, Module } from './types';

const MODULES: Record<Level, Record<string, () => Module>> = {
${blocks}
};

export function getModule(level: Level, moduleId: string): Module | null {
  const fn = MODULES[level]?.[moduleId];
  return fn ? fn() : null;
}

export function listModules(level: Level): Module[] {
  const bucket = MODULES[level];
  if (!bucket) return [];
  return Object.keys(bucket).sort().map(id => bucket[id]());
}

export function hasModule(level: Level, moduleId: string): boolean {
  return !!MODULES[level]?.[moduleId];
}

export function listModuleSummaries(level: Level): Array<{
  id: string;
  title: string;
  units_count: number;
}> {
  return listModules(level).map(m => ({
    id: m.id,
    title: m.title,
    units_count: m.units.length,
  }));
}
`;

  fs.writeFileSync(loaderPath, content);
  console.log(`Loader regenerated: ${loaderPath}`);
}

function collectFiles() {
  const out = [];
  // igorfina = trilha do Igorfina (Manual do F#did@), explicações em PT como no Novice.
  // prenovice = Primeiros passos (Pré-Novice): aula em motion + Palavras, sem Role-play nem Guided Chat.
  for (const level of ['novice', 'inter', 'advanced', 'igorfina', 'prenovice']) {
    const dir = path.join(SRC, level);
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir).sort()) {
      if (!name.endsWith('.md')) continue;
      out.push({ level, name, absPath: path.join(dir, name), relPath: `${level}/${name}` });
    }
  }
  return out;
}

function write(f, mod) {
  const dir = path.join(OUT, f.level);
  fs.mkdirSync(dir, { recursive: true });
  const m = f.name.match(/^M(\d+)/);
  if (!m) throw new Error(`Cannot extract module number from ${f.name}`);
  const outFile = path.join(dir, `M${m[1]}.json`);
  // Inter/Advanced: strip PT fields (regra "zero PT visivel ao usuario+Inter").
  // Markdown source pode manter bilingue como orientacao; JSON entregue ao app
  // fica EN-only. Mobile ja faz fallback p/ label_en quando label_pt ausente.
  const cleaned = (f.level === 'novice' || f.level === 'igorfina' || f.level === 'prenovice') ? mod : stripPortugueseFields(mod);
  fs.writeFileSync(outFile, JSON.stringify(cleaned, null, 2) + '\n');
}

function stripPortugueseFields(mod) {
  function stripObjs(arr) {
    return arr?.map(o => {
      const { label_pt, hint_pt, ...rest } = o;
      return rest;
    });
  }
  function stripLS(arr) {
    return arr?.map(p => {
      // context em Novice eh PT ("saudacao informal..."); em Inter+ deve ser EN.
      // Nao removemos context (mobile usa pra subtitulo), mas se vier PT, fica
      // como vier — auditoria pega depois.
      return p;
    });
  }
  return {
    ...mod,
    units: mod.units?.map(u => ({
      ...u,
      roleplay:     u.roleplay    ? { ...u.roleplay,    objectives: stripObjs(u.roleplay.objectives) } : u.roleplay,
      guided_chat:  u.guided_chat ? { ...u.guided_chat, objectives: stripObjs(u.guided_chat.objectives) } : u.guided_chat,
      listening_speaking: stripLS(u.listening_speaking),
    })),
  };
}

function countGrammar(mod)    { return mod.units.reduce((a, u) => a + (u.grammar?.length || 0), 0); }
function countLS(mod)         { return mod.units.reduce((a, u) => a + (u.listening_speaking?.length || 0), 0); }
function countObjectives(mod, kind) {
  return mod.units.reduce((a, u) => a + (u[kind]?.objectives?.length || 0), 0);
}

function validate(mod, relPath) {
  if (!mod.id)               throw new Error(`Missing module id`);
  if (!mod.units?.length)    throw new Error(`No units found`);
  for (const u of mod.units) {
    if (!u.grammar?.length)             throw new Error(`Unit ${u.id}: no grammar exercises`);
    if (!u.listening_speaking?.length)  throw new Error(`Unit ${u.id}: no L/S phrases`);
    // Pré-Novice: só Palavras (+ a fala curta); a aula em motion vem de data/aulas.
    if (mod.level !== 'PreNovice') {
      if (!u.roleplay)                    throw new Error(`Unit ${u.id}: missing role-play`);
      if (!u.guided_chat)                 throw new Error(`Unit ${u.id}: missing guided-chat`);
      if (!u.roleplay.objectives?.length) throw new Error(`Unit ${u.id} role-play: 0 objectives`);
      if (!u.guided_chat.objectives?.length) throw new Error(`Unit ${u.id} guided-chat: 0 objectives`);
    }
    for (const ex of u.grammar) {
      if (ex.type !== 'short_write' && ex.type !== 'learn_card' && !ex.answer) {
        throw new Error(`Unit ${u.id}: grammar exercise missing answer (type=${ex.type})`);
      }
    }
  }
}

// ─── Module-level parsing ─────────────────────────────────────────

function parseModule(absPath) {
  const text = fs.readFileSync(absPath, 'utf8');

  const h2 = splitByHeader(text, 2);
  const prelude = h2[0].body;
  const mod = parseModulePrelude(prelude);
  mod.module_chunks = [];
  mod.units = [];
  mod.cross_unit_consolidation = [];

  for (let i = 1; i < h2.length; i++) {
    const sec = h2[i];
    if (/^Module chunks introduced/i.test(sec.title)) {
      mod.module_chunks = parseBulletList(sec.body);
    } else if (/^Unit /i.test(sec.title)) {
      mod.units.push(parseUnit(sec.title, sec.body));
    } else if (/^Cross-unit consolidation/i.test(sec.title)) {
      mod.cross_unit_consolidation = parseBulletList(sec.body);
    }
  }
  return mod;
}

function parseModulePrelude(text) {
  const h1 = text.match(/^#\s+Module\s+(M\d+)\s*[—–-]\s*(.+)$/m);
  if (!h1) throw new Error('Module h1 header not found');
  const id    = h1[1];
  const title = h1[2].trim();

  return {
    id,
    title,
    level: extractLevel(parseBlockquoteField(text, 'Level')),
    block: extractBlock(parseBlockquoteField(text, 'Block')),
    units_range: extractUnitRange(parseBlockquoteField(text, 'Units')),
    theme: parseBlockquoteField(text, 'Theme'),
    goal:  parseBlockquoteField(text, 'Module goal'),
    connects_to: parseBlockquoteField(text, 'Connects to') || undefined,
  };
}

// ─── Unit parsing ─────────────────────────────────────────────────

function parseUnit(headerTitle, body) {
  const m = headerTitle.match(/^Unit\s+(\w+)\s*[—–-]\s*(.+)$/);
  if (!m) throw new Error(`Bad unit header: ${headerTitle}`);
  const id    = m[1];
  const title = m[2].trim();

  const sub_cefr          = extractBlock(parseBlockquoteField(body, 'Sub-CEFR'));
  const grammar_focus     = parseBlockquoteField(body, 'Grammar focus');
  const tense             = parseBlockquoteField(body, 'Tense') || undefined;
  const markers           = parseMarkers(parseBlockquoteField(body, 'Markers'));
  const real_life_context = parseBlockquoteField(body, 'Real-life context');

  const h3 = splitByHeader(body, 3);
  let grammar = [], listening_speaking = [], roleplay = null, guided_chat = null;
  for (const s of h3) {
    if (!s.title) continue;
    if      (/^\s*\d+\.\s*Grammar/i.test(s.title))           grammar = parseGrammar(s.body);
    else if (/^\s*\d+\.\s*Listening|Speaking/i.test(s.title)) listening_speaking = parseLS(s.body);
    else if (/^\s*\d+\.\s*Role-?play/i.test(s.title))         roleplay = parseRolePlay(s.body);
    else if (/^\s*\d+\.\s*Guided\s+Chat/i.test(s.title))      guided_chat = parseGuidedChat(s.body);
  }

  return { id, title, sub_cefr, grammar_focus, tense, markers, real_life_context, grammar, listening_speaking, roleplay, guided_chat };
}

// ─── Grammar parsing ──────────────────────────────────────────────

function parseGrammar(body) {
  const items = splitNumberedList(body);
  return items.map(parseGrammarExercise);
}

function parseGrammarExercise(raw) {
  const firstLine = raw.split('\n')[0];
  const typeMatch = firstLine.match(/\*\*([a-z_]+)\*\*/);
  if (!typeMatch) throw new Error(`Cannot find exercise type in: ${firstLine.slice(0, 80)}`);
  const type = typeMatch[1];

  // Captura tudo apos o em-dash/hyphen. Pra padrao classico — "sentence"
  // pega a quoted string; pra padroes com contexto extra (ex: 'Alguem diz
  // "X" Reação:'), preserva a frase inteira pra UI exibir.
  const fullMatch = firstLine.match(/[—–-]\s+(.+)$/);
  const quotedOnly = firstLine.match(/[—–-]\s*"([^"]+)"\s*$/);
  const ex = { type };
  if (quotedOnly) {
    ex.sentence = quotedOnly[1];
  } else if (fullMatch) {
    // Strip surrounding quotes se a frase inteira esta entre aspas
    ex.sentence = fullMatch[1].replace(/^"(.*)"$/, '$1').trim();
  }

  const passage        = field(raw, 'Passage');
  const question       = field(raw, 'Question');
  const options        = field(raw, 'Options');
  const choices        = field(raw, 'Choices');
  const hint           = field(raw, 'Hint');
  const answer         = field(raw, 'Answer');
  const accepts        = field(raw, 'Accepts');   // variantes adicionais aceitas (slash-separated)
  const explanation    = field(raw, 'Explanation');
  const contextPt      = field(raw, 'Context PT') || field(raw, 'context_pt');
  const wordsField     = field(raw, 'Words');
  const prompt         = field(raw, 'Prompt');
  const example_answer = field(raw, 'Example answer') || field(raw, 'Example');
  const listen         = field(raw, 'Listen');   // texto que o botão "Ouvir" toca
  const tap            = field(raw, 'Tap');      // palavra do enunciado que o aluno toca (treino do toque)
  const review         = field(raw, 'Review');   // passo de revisão: unidade de onde vem o item (ex.: PN01)
  const cards          = field(raw, 'Cards');    // learn_card: "inglês = português | ..."

  if (passage)        ex.passage = stripQuotes(passage);
  if (question)       ex.question = question;
  if (options)        ex.options = splitSlash(options);
  if (choices)        ex.choices = splitSlash(choices);
  if (hint)           ex.hint = hint;
  if (answer)         ex.answer = answer;
  if (accepts)        ex.accepts = splitSlash(accepts);
  if (explanation)    ex.explanation = explanation;
  if (contextPt)      ex.context_pt = contextPt;
  if (wordsField)     ex.words = splitSlash(wordsField);
  if (prompt)         ex.prompt = prompt;
  if (example_answer) ex.example_answer = example_answer;
  if (listen)         ex.listen = listen;
  if (tap)            ex.tap = tap;
  if (review)         ex.review = review;
  if (type === 'learn_card') {
    if (!cards) throw new Error(`learn_card sem **Cards**: ${firstLine.slice(0, 80)}`);
    ex.cards = cards.split('|').map(c => {
      const i = c.indexOf(' = ');
      if (i < 0) throw new Error(`Cartão sem " = ": ${c}`);
      return { en: c.slice(0, i).trim(), pt: c.slice(i + 3).trim() };
    });
    ex.answer = '';
  }

  return ex;
}

// ─── L/S parsing ──────────────────────────────────────────────────

function parseLS(body) {
  const items = splitNumberedList(body);
  return items.map(raw => {
    const m = raw.match(/\*\*"([^"]+)"\*\*\s*[—–-]\s*(.+?)(?:\n|$)/);
    if (!m) throw new Error(`Bad L/S phrase: ${raw.slice(0, 80)}`);
    return { text: m[1].trim(), context: m[2].trim() };
  });
}

// ─── Role-play parsing ────────────────────────────────────────────

function parseRolePlay(body) {
  const idx = body.search(/\*\*Sub-objectives\*\*/);
  if (idx < 0) throw new Error('Role-play: missing **Sub-objectives** section');

  const head = body.slice(0, idx);
  const rest = body.slice(idx);

  const scenario        = field(head, 'Cenário');
  const voiced_by       = stripBackticks(field(head, 'Voiced by'));
  const persona         = field(head, 'Persona');
  const persona_outfit  = stripBackticks(field(head, 'Persona outfit'));
  const time_budget_sec = parseTimeBudget(field(head, 'Time budget'));
  const opening_line    = stripQuotes(field(head, 'Opening line'));

  const objectives = parseObjectives(rest);

  const closeMatch = rest.match(/\*\*Closing cue\*\*:\s*([^\n]+)/i);
  const closing_cue = closeMatch ? stripQuotes(closeMatch[1].trim()) : '';

  const flowMatch = rest.match(/\*\*Suggested flow\*\*[\s\S]*?(?=\n\*\*Evaluation focus\*\*|$)/i);
  const suggested_flow = flowMatch ? flowMatch[0].trim() : undefined;

  const evalMatch = rest.match(/\*\*Evaluation focus\*\*:?\s*([\s\S]*)$/i);
  const evaluation_focus = evalMatch ? parseBulletList(evalMatch[1]) : [];

  const scripted = parseScripted(body);

  return { scenario, voiced_by, persona, persona_outfit, time_budget_sec, opening_line, objectives, closing_cue, suggested_flow, evaluation_focus, ...(scripted ? { scripted } : {}) };
}

// ─── Guided Chat parsing ──────────────────────────────────────────

function parseGuidedChat(body) {
  const idx = body.search(/\*\*Sub-objectives\*\*/);
  if (idx < 0) throw new Error('Guided chat: missing **Sub-objectives** section');

  const head = body.slice(0, idx);
  const rest = body.slice(idx);

  const scenario        = field(head, 'Cenário');
  const voiced_by       = stripBackticks(field(head, 'Voiced by'));
  const persona         = field(head, 'Persona');
  const persona_outfit  = stripBackticks(field(head, 'Persona outfit'));
  const opening_message = stripQuotes(field(head, 'Opening message'));

  const { intro_pt, intro_en } = parseLangField(head, 'Intro');

  const objectives = parseObjectives(rest);

  const closeMatch = rest.match(/\*\*Closing cue\*\*:\s*([^\n]+)/i);
  const closing_cue = closeMatch ? stripQuotes(closeMatch[1].trim()) : '';

  const { intro_pt: recap_pt, intro_en: recap_en } = parseLangField(rest, 'Recap');

  const scriptMatch = rest.match(/\*\*Script\*\*[\s\S]*$/i);
  const suggested_script = scriptMatch ? scriptMatch[0].trim() : undefined;

  const scripted = parseScripted(body);

  return { scenario, voiced_by, persona, persona_outfit, intro_pt, intro_en, opening_message, objectives, closing_cue, recap_pt, recap_en, suggested_script, ...(scripted ? { scripted } : {}) };
}

// ─── Objectives parsing (shared) ──────────────────────────────────

function parseObjectives(text) {
  const start = text.search(/\*\*Sub-objectives\*\*/);
  if (start < 0) return [];
  const after = text.slice(start);
  const endIdx = after.search(/\n\*\*Closing cue\*\*/i);
  const listText = endIdx > 0 ? after.slice(0, endIdx) : after;

  const items = splitNumberedList(listText);
  return items.map((raw, idx) => {
    const id            = parseInt(field(raw, 'id') || String(idx + 1), 10);
    const label_pt      = stripQuotes(field(raw, 'label_pt'));
    const label_en      = stripQuotes(field(raw, 'label_en'));
    const hidden_prompt = stripQuotes(field(raw, 'hidden_prompt'));
    const hint_pt       = stripQuotes(field(raw, 'hint_pt'));
    const hint_en       = stripQuotes(field(raw, 'hint_en'));
    // examples_pass / examples_fail: pipe-separated no MD.
    // Usados pra ancorar o judge LLM em casos de discriminacao fina
    // (form + tense + intent pra user-asks objs).
    const examples_pass = splitPipes(field(raw, 'examples_pass') || field(raw, 'example_pass'));
    const examples_fail = splitPipes(field(raw, 'examples_fail') || field(raw, 'example_fail'));
    // Inter/Advanced: descartar campos PT (regra "zero PT no Inter+").
    // Markdown source pode manter bilingue como orientacao da autora;
    // JSON entregue ao app fica EN-only. Mobile ja faz fallback p/ EN.
    return {
      id,
      label_pt,
      label_en,
      hidden_prompt,
      ...(hint_pt ? { hint_pt } : {}),
      ...(hint_en ? { hint_en } : {}),
      ...(examples_pass.length ? { examples_pass } : {}),
      ...(examples_fail.length ? { examples_fail } : {}),
    };
  });
}

function splitPipes(s) {
  if (!s) return [];
  return s.split('|').map(t => t.trim()).filter(Boolean);
}

// ─── Generic parsing helpers ──────────────────────────────────────

function splitByHeader(text, level) {
  const hashes = '#'.repeat(level);
  const lines = text.split('\n');
  const out = [];
  let current = { title: '', body: [] };
  const rx = new RegExp(`^${hashes}\\s+(.+)`);
  const deeper = hashes + '#';
  for (const line of lines) {
    if (line.startsWith(deeper)) {
      current.body.push(line);
      continue;
    }
    const m = line.match(rx);
    if (m) {
      out.push({ title: current.title, body: current.body.join('\n') });
      current = { title: m[1].trim(), body: [] };
    } else {
      current.body.push(line);
    }
  }
  out.push({ title: current.title, body: current.body.join('\n') });
  return out;
}

function splitNumberedList(text) {
  const lines = text.split('\n');
  const items = [];
  let current = null;
  for (const line of lines) {
    const m = line.match(/^(\d+)\.\s+(.*)$/);
    if (m) {
      if (current !== null) items.push(current.join('\n'));
      current = [m[2]];
    } else if (current !== null) {
      current.push(line);
    }
  }
  if (current !== null) items.push(current.join('\n'));
  return items;
}

function parseBulletList(text) {
  return text
    .split('\n')
    .map(l => l.match(/^\s*[-*]\s+(.+)/))
    .filter(Boolean)
    .map(m => m[1].trim());
}

function parseBlockquoteField(text, name) {
  // Matches "**Name**: value" stopping at | or end of line
  const escName = escapeRegex(name);
  const rx = new RegExp(`\\*\\*${escName}\\*\\*:\\s*([^\\n|]+?)(?=\\s*\\||\\n|$)`, 'i');
  const m = text.match(rx);
  return m ? m[1].trim() : '';
}

function field(text, name) {
  // Matches "**name**: value" up to end of line (used for nested fields inside list items)
  const escName = escapeRegex(name);
  const rx = new RegExp(`\\*\\*${escName}\\*\\*:\\s*([^\\n]+)`, 'i');
  const m = text.match(rx);
  return m ? m[1].trim() : '';
}

function parseLangField(text, name) {
  // Match "**Name (em PT)**: ..." or "**Name (PT)**: ..." or "**Name (em EN)**: ..."
  const escName = escapeRegex(name);
  const rx = new RegExp(`\\*\\*${escName}\\s*\\(([^)]+)\\)\\*\\*:\\s*([^\\n]+)`, 'i');
  const m = text.match(rx);
  if (!m) return { intro_pt: undefined, intro_en: undefined };
  const langTag = m[1].toLowerCase();
  const value   = stripQuotes(m[2].trim());
  if (langTag.includes('pt')) return { intro_pt: value, intro_en: undefined };
  return { intro_pt: undefined, intro_en: value };
}

function splitSlash(s) {
  return s.split('/').map(x => x.trim()).filter(Boolean);
}

function stripQuotes(s) {
  if (!s) return s;
  return s.trim().replace(/^[“"']\s*/, '').replace(/\s*[”"']$/, '');
}

function stripBackticks(s) {
  if (!s) return s;
  return s.trim().replace(/`/g, '');
}

function parseTimeBudget(s) {
  const m = (s || '').match(/(\d+)/);
  return m ? parseInt(m[1], 10) : 180;
}

function parseMarkers(s) {
  if (!s || s.trim() === '—' || s.trim() === '-' || s.trim() === '') return [];
  return [...s.matchAll(/\[(\w+)\]/g)].map(m => m[1]);
}

function extractLevel(s) {
  if (/Manual|Igorfina/i.test(s)) return 'Igorfina';
  // Antes do Novice: "Pré-Novice" também casa com /Novice/.
  if (/Pr[ée]-?\s*Novice|Primeiros passos/i.test(s)) return 'PreNovice';
  if (/Novice/i.test(s))   return 'Novice';
  if (/Inter/i.test(s))    return 'Inter';
  if (/Advanced/i.test(s)) return 'Advanced';
  return s || 'Novice';
}

function extractBlock(s) {
  const m = (s || '').match(/(A1|A2|B1|B2|C1|C2)/);
  return m ? m[1] : 'A1';
}

function extractUnitRange(s) {
  const m = (s || '').match(/\(([^)]+)\)/);
  return m ? m[1] : (s || '').trim();
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ─── Audio manifest stamping ──────────────────────────────────────
// audio-manifest.json: { "<sha1(text)>": "https://cdn.../path.flac" }
// Populated by scripts/generate-ls-audio.mjs. Compile script just stamps
// the matching URL into each LSPhrase. Phrases without an entry remain
// without audio_url and mobile falls back to /api/tts at runtime.

export function ttsHash(text) {
  return crypto.createHash('sha1').update(text.trim().toLowerCase()).digest('hex').slice(0, 16);
}

function loadAudioManifest() {
  const p = path.join(OUT, 'audio-manifest.json');
  if (!fs.existsSync(p)) return {};
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    console.warn(`audio-manifest.json invalid (${e.message}), ignoring`);
    return {};
  }
}

// Trilha de personagem (Igorfina): a chave leva o personagem e a imitação da unidade, senão uma
// frase igual à da Charlotte pegaria o áudio dela (voz errada). Mesma regra em generate-ls-audio.mjs.
export function audioKey(mod, unit, text) {
  if (String(mod.level).toLowerCase() !== 'igorfina') return ttsHash(text);
  const imp = unit?.roleplay?.persona_outfit?.match(/^igorfina_(president|hoops)$/)?.[1] ?? 'base';
  return ttsHash(`igorfina|${imp}|${text}`);
}

function stampAudioUrls(mod, audioManifest) {
  for (const unit of mod.units) {
    for (const phrase of unit.listening_speaking ?? []) {
      const url = audioManifest[audioKey(mod, unit, phrase.text)];
      if (url) phrase.audio_url = url; else delete phrase.audio_url;
    }
  }
}
