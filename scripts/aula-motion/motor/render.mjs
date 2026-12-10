#!/usr/bin/env node
// Renderiza uma aula em motion com o motor genérico (horizontal 1280x720).
//   node scripts/aula-motion/motor/render.mjs pre-novice-02            # aula.mp4, poster.jpg, legendas.vtt, timings.json, storyboard
//   node scripts/aula-motion/motor/render.mjs pre-novice-02 --stills   # só o storyboard (rápido)
// Lê docs/content/aula-motion/<id>/: aula.json (falas e pausas), cena.json (cenas, imagens e cartões),
// audio/*.mp3 (voices.mjs) e audio/*.words.json (palavras.mjs). Não chama nenhuma API.
//
// cena.json:
//   images: { nome: { src: "pasta/cenas/x.jpg" (relativo a docs/content/aula-motion), heads: { speaker: [x, y] } } }  (coordenadas em 1280x723)
//   beats: lista em ordem. Cada um:
//     { type: "image", img, lines: [...], title?: true (só o 1º), focus?: speaker, ask?: { speaker, text, pt?, line, from?, side? } }
//     { type: "cards", lines: [...], heading?, cards: [{ en, pt?, alias?: [], at?: [linha, palavra], size? }], tips?: [{ html, at: [linha, palavra], top? }] }
//     { type: "review", line, heading?, footer? }   (as palavras vêm de aula.keys)
//     { type: "end", t?, s?, b? }
//   Uma fala com "checkpoint" vira pausa logo depois dela. "show": { lXX: índice da palavra } escolhe quando a pergunta aparece.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const ID = process.argv[2];
if (!ID) throw new Error("uso: node scripts/aula-motion/motor/render.mjs <id da aula> [--stills]");
const ROOT = resolve(new URL("../../..", import.meta.url).pathname);
const OUT = join(ROOT, "docs/content/aula-motion", ID);
const CACHE = join(ROOT, "scripts/aula-motion/.cache", ID);
const BOARD = join(OUT, "storyboard");
mkdirSync(CACHE, { recursive: true });
const FPS = 30, STILLS = process.argv.includes("--stills");
const dur = (f) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString());
const run = (args) => execFileSync("ffmpeg", ["-y", "-v", "error", ...args]);
const aula = JSON.parse(readFileSync(join(OUT, "aula.json"), "utf8"));
const cena = JSON.parse(readFileSync(join(OUT, "cena.json"), "utf8"));
const mp3 = (id) => join(OUT, "audio", `${id}.mp3`);
const words = Object.fromEntries(aula.lines.map((l) => {
  const f = join(OUT, "audio", `${l.id}.words.json`);
  return [l.id, existsSync(f) ? JSON.parse(readFileSync(f, "utf8")).words : []];
}));
const lineOf = (id) => aula.lines.find((l) => l.id === id);
// tempos dos pedaços das falas montadas em voices.mjs (segments)
const segs = Object.fromEntries(aula.lines.filter((l) => existsSync(join(OUT, "audio", `${l.id}.segs.json`))).map((l) => [l.id, JSON.parse(readFileSync(join(OUT, "audio", `${l.id}.segs.json`), "utf8"))]));

// ---------- linha do tempo ----------
const lines = {}, cps = [], r3 = (x) => Number(x.toFixed(3));
const put = (id, start) => { lines[id] = { start: r3(start), end: r3(start + dur(mp3(id))) }; return lines[id].end; };
const wAt = (id, i) => lines[id].start + (words[id][Math.min(i, words[id].length - 1)]?.start ?? 0);
const beats = cena.beats.map((b) => ({ ...b }));
let t = 0, prevLine = null;
beats.forEach((b, i) => {
  b.at = i === 0 ? 0 : r3(t + (b.type === "end" ? .6 : .5));
  if (b.type === "end") { t = b.at; return; }
  const ids = b.type === "review" ? [b.line] : b.lines;
  ids.forEach((id, j) => {
    const l = lineOf(id);
    let s;
    if (i === 0 && j === 0) s = 2.8;
    else if (j === 0) s = b.at + (b.type === "image" ? 1.0 : .75);
    else s = t + (l.lang === "en" && lineOf(prevLine).lang === "en" ? .45 : .6);
    t = put(id, s);
    const before = prevLine;
    prevLine = id;
    if (l.checkpoint) {
      const cp = aula.checkpoints.find((c) => c.id === l.checkpoint);
      const at = lines[id].end + .6;
      const sw = cena.show?.[id];
      // a pergunta pode estar na fala anterior ("Sua vez! Escute o Astro." e depois o áudio do Astro)
      const turn = (x) => x && /sua vez/i.test(lineOf(x).text);
      const askId = turn(id) ? id : turn(before) && !lineOf(before).checkpoint ? before : id;
      cps.push({ ...cp, showAt: r3(sw !== undefined ? wAt(id, sw) : lines[askId].start + .3), turnAt: r3(lines[askId].start), saysTurn: turn(askId), at: r3(at), revealEnd: r3(at + 1.6) });
      t = at + 1.6;
    }
  });
});
beats.forEach((b, i) => { b.next = beats[i + 1]?.at ?? t + 3; });
const total = r3(beats.at(-1).at + 3.2);
console.log(`${ID}: ${total} s; pausas em ${cps.map((c) => c.at.toFixed(1)).join(", ")} s`);

const browser = await chromium.launch({ args: ["--allow-file-access-from-files"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto(pathToFileURL(join(ROOT, "scripts/aula-motion/motor/aula.html")).href, { waitUntil: "load" });
await page.evaluate(() => document.fonts.ready);
await page.evaluate((d) => window.setup(d), { aula, cena, lines, words, cps, beats, segs });
await page.evaluate(() => document.fonts.ready);

// storyboard: começo de cada cena, fim de cada fala em inglês e cada pausa
const board = [["00-abertura", 1.2]];
beats.forEach((b, i) => {
  const n = String(i + 1).padStart(2, "0");
  if (b.type === "end") return board.push([`${n}-final`, total - .3]);
  const ids = b.type === "review" ? [b.line] : b.lines;
  for (const id of ids) {
    const l = lineOf(id);
    if (l.lang === "en" || b.type !== "image") board.push([`${n}-${b.type}-${id}`, lines[id].end - .05]);
    const cp = cps.find((c) => c.id === l.checkpoint);
    if (cp) board.push([`${n}-pausa-${cp.id}`, cp.at + .5]);
  }
  if (b.type === "image" && !ids.some((id) => lineOf(id).lang === "en" || lineOf(id).checkpoint)) board.push([`${n}-image`, lines[ids[0]].end - .3]);
});
rmSync(BOARD, { recursive: true, force: true }); mkdirSync(BOARD);
for (const [name, s] of board) {
  await page.evaluate((x) => window.seek(x), s);
  const png = join(CACHE, `${name}.png`);
  await page.screenshot({ path: png });
  run(["-i", png, "-vf", "scale=480:-1:flags=lanczos", join(BOARD, `${name}.png`)]);
}
console.log(`storyboard ok: ${board.length} quadros em ${BOARD}`);
if (STILLS) { await browser.close(); process.exit(0); }

// ---------- som ----------
const parts = [];
const sfx = (name, args) => { const f = join(CACHE, name + ".wav"); run([...args, "-ar", "44100", "-ac", "1", f]); return f; };
const whoosh = sfx("whoosh", ["-f", "lavfi", "-i", "anoisesrc=color=pink:duration=0.7:seed=7", "-af", "bandpass=f=1100:w=900,afade=t=in:d=0.3:curve=exp,afade=t=out:st=0.3:d=0.4,volume=0.18"]);
const pop = sfx("pop", ["-f", "lavfi", "-i", "sine=frequency=520:duration=0.09", "-af", "afade=t=out:st=0.01:d=0.08,volume=0.16"]);
const chime = sfx("chime", ["-f", "lavfi", "-i", "aevalsrc=0.08*sin(2*PI*880*t)*exp(-7*t)*lt(t\\,0.12)+0.08*sin(2*PI*1320*(t-0.12))*exp(-6*(t-0.12))*gte(t\\,0.12):s=44100:d=0.6"]);
parts.push([whoosh, 1.8]);
beats.forEach((b, i) => { if (i > 0) parts.push([whoosh, b.at - .1]); });
// "pop" quando entra cada cartão (1ª menção) e cada palavra da revisão
const pops = await page.evaluate(() => BEATS.flatMap((b) => {
  if (b.type === "cards") { const ms = b.lines.flatMap((id) => mentions(id)); return b.cards.map((c) => ms.find((m) => [c.en, ...(c.alias || [])].some((x) => nrm(x) === m.key))?.t).filter(Boolean); }
  if (b.type === "review") return mentions(b.line).map((m) => m.t);
  return [];
}));
for (const p of pops) parts.push([pop, p]);
for (const c of cps) parts.push([pop, c.showAt], [chime, c.at + .15]);
for (const id of Object.keys(lines)) parts.push([mp3(id), lines[id].start]);
const mixf = join(CACHE, "mix.wav");
const bus = (outf, list) => run([...list.flatMap(([f]) => ["-i", f]), "-filter_complex",
  list.map(([, s], i) => `[${i}:a]aresample=44100,pan=mono|c0=c0,adelay=${Math.round(s * 1000)}:all=1[a${i}]`).join(";") + ";" +
  list.map((_, i) => `[a${i}]`).join("") + `amix=inputs=${list.length}:normalize=0:duration=longest,apad[o]`,
  "-map", "[o]", "-ac", "1", "-ar", "44100", "-t", String(total), outf]);
const pre = join(CACHE, "pre.wav"), key = join(CACHE, "key.wav");
bus(pre, parts);
bus(key, parts.filter(([f]) => f.endsWith(".mp3")));
const loud = (() => { const r = spawnSync("ffmpeg", ["-hide_banner", "-i", pre, "-af", "ebur128", "-f", "null", "-"], { encoding: "utf8" }); return Number(r.stderr.match(/I:\s+(-?[\d.]+) LUFS\s*\n\s*Threshold/)[1]); })();
const gain = (-16 - loud).toFixed(2);
// som ambiente (loop de 30 s): inteiro nas cenas com imagem, baixo na tipografia, some no final; abaixa quando alguém fala
const AMB = join(ROOT, "docs/content/aula-motion/sons/rua-dia.flac");
const BED = 0.6, LOW = 0.14, RAMP = 0.7;
const wins = beats.filter((b) => b.type === "image").map((b) => [b.at, b.next]);
const win = ([a, b]) => `min(clip((t-${a.toFixed(2)})/${RAMP},0,1),clip((${(b + RAMP).toFixed(2)}-t)/${RAMP},0,1))`;
const endAt = beats.at(-1).at;
const env = `${BED}*(${LOW}+(1-${LOW})*${wins.map(win).reduce((x, y) => `max(${x},${y})`)})*clip((${(endAt + 1.2).toFixed(2)}-t)/1.2,0,1)*clip(t/1.2,0,1)`;
run(["-stream_loop", "-1", "-i", AMB, "-i", pre, "-i", key, "-filter_complex",
  `[0:a]aresample=44100,atrim=0:${total},asetpts=N/SR/TB,volume='${env}':eval=frame[amb];` +
  `[2:a]volume=${gain}dB,pan=stereo|c0=c0|c1=c0[k];` +
  `[amb][k]sidechaincompress=threshold=0.03:ratio=5:attack=60:release=600[duck];` +
  `[1:a]volume=${gain}dB,pan=stereo|c0=0.7071*c0|c1=0.7071*c0[v];` +
  `[v][duck]amix=inputs=2:normalize=0:duration=first,alimiter=limit=0.84:level=false[o]`,
  "-map", "[o]", "-ac", "2", "-ar", "44100", "-t", String(total), mixf]);
console.log("som ok");

// ---------- vídeo ----------
const out = join(OUT, "aula.mp4");
const ff = spawn("ffmpeg", ["-y", "-v", "error", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-", "-i", mixf, "-map", "0:v", "-map", "1:a",
  "-c:v", "libx264", "-preset", "slow", "-crf", "23", "-pix_fmt", "yuv420p", "-profile:v", "high", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "-shortest", out],
  { stdio: ["pipe", "inherit", "inherit"] });
const N = Math.round(total * FPS);
for (let f = 0; f < N; f++) {
  await page.evaluate((x) => window.seek(x), f / FPS);
  const buf = await page.screenshot({ type: "jpeg", quality: 92 });
  if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once("drain", r));
  if (f % 600 === 0) console.log(`  ${f}/${N}`);
}
ff.stdin.end();
await new Promise((r, j) => ff.on("close", (c) => (c === 0 ? r() : j(new Error(`ffmpeg ${c}`)))));

// pôster: o fim da 1ª fala em inglês
const firstEn = aula.lines.find((l) => l.lang === "en");
await page.evaluate((x) => window.seek(x), lines[firstEn.id].end - .05);
await page.screenshot({ path: join(OUT, "poster.jpg"), type: "jpeg", quality: 82 });
await browser.close();

// legenda e tempos para o player interativo
const ts = (s) => new Date(Math.round(s * 1000)).toISOString().slice(11, 23);
const ids = Object.keys(lines);
const hold = (id, i) => r3(Math.min(lines[id].end + .6, i + 1 < ids.length ? lines[ids[i + 1]].start - .05 : lines[id].end + .6));
writeFileSync(join(OUT, "legendas.vtt"), `WEBVTT\n\n${ids.map((id, i) => {
  const l = lineOf(id);
  return `${i + 1}\n${ts(lines[id].start)} --> ${ts(hold(id, i))}\n<v ${aula.speakers[l.speaker].name}>${l.text.replace(/[{}]/g, "").replace(/([.?!]\s+)([a-zà-ú])/g, (_, a, b) => a + b.toUpperCase())}${l.pt ? `\n(${l.pt})` : ""}`;
}).join("\n\n")}\n`);
writeFileSync(join(OUT, "timings.json"), `${JSON.stringify({
  id: aula.id, format: "1280x720", duration: total,
  checkpoints: cps.map(({ id, showAt, at, revealEnd }) => ({ id, showAt, at, revealEnd })),
  cues: ids.map((id, i) => ({ id, start: lines[id].start, end: hold(id, i) })),
}, null, 2)}\n`);
console.log(`ok: ${out} ${total} s ${(Number(execFileSync("stat", ["-f", "%z", out]).toString()) / 1e6).toFixed(2)} MB`);
