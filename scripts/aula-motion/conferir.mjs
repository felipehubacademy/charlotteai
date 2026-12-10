#!/usr/bin/env node
// Conferência rígida das falas gravadas: cada áudio é transcrito (números e letras por extenso) e comparado
// PALAVRA POR PALAVRA com o texto. Acusa palavra repetida, faltando ou sobrando, e inglês dito em português.
//   node scripts/aula-motion/conferir.mjs docs/content/aula-motion/pre-novice-06 [...]
// Nas falas montadas em pedaços (segments), confere também cada pedaço: duração e uma palavra só.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"]).toString().trim();
const KEY = (readFileSync(resolve(common, "../.env.local"), "utf8").match(/^OPENAI_API_KEY=(.*)$/m) || [])[1]?.trim().replace(/^"|"$/g, "");
const nrm = (s) => s.toLowerCase().replace(/[’']/g, "").replace(/-/g, " ").replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
const PROMPT = "Transcreva exatamente, palavra por palavra, sem corrigir nem resumir, inclusive repetições. A fala mistura português e inglês. Escreva números e letras por extenso, na língua em que foram falados (four, quatro).";
const EQ = { ok: ["okay"], okay: ["ok"], o: ["oh", "zero"], oh: ["o", "zero"], zero: ["o", "oh"], brazil: ["brasil"], bye: ["by"], wanna: ["want"], e: ["ee", "i"], g: ["jee", "gee"], i: ["eye", "ai"], a: ["ay"], ty: ["tee", "tai", "t"], teen: ["tin"], para: ["pra"], quase: ["quasi"], mom: ["mum"], phone: ["fone"], para2: [] };
const same = (a, b) => a === b || (EQ[a] || []).includes(b) || (EQ[b] || []).includes(a);
async function hear(file) {
  const fd = new FormData();
  fd.append("file", new Blob([readFileSync(file)], { type: "audio/mpeg" }), "a.mp3");
  fd.append("model", "gpt-4o-transcribe"); fd.append("prompt", PROMPT);
  const r = await fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${KEY}` }, body: fd });
  return nrm((await r.json()).text || "");
}
// alinhamento simples (distância de edição) para listar o que sobrou e o que faltou
function diff(want, got) {
  const a = want.split(" "), b = got.split(" "), n = a.length, m = b.length;
  const D = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + (same(a[i - 1], b[j - 1]) ? 0 : 1));
  const extra = [], missing = []; let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && D[i][j] === D[i - 1][j - 1] + (same(a[i - 1], b[j - 1]) ? 0 : 1)) { if (!same(a[i - 1], b[j - 1])) { missing.push(a[i - 1]); extra.push(b[j - 1]); } i--; j--; }
    else if (j > 0 && D[i][j] === D[i][j - 1] + 1) { extra.push(b[j - 1]); j--; }
    else { missing.push(a[i - 1]); i--; }
  }
  return { extra: extra.reverse(), missing: missing.reverse() };
}
const dur = (f) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString());
let problems = 0;
for (const dir of process.argv.slice(2)) {
  const aula = JSON.parse(readFileSync(join(dir, "aula.json"), "utf8"));
  const items = [...aula.lines, ...aula.checkpoints.flatMap((c) => Object.values(c.feedback))];
  for (const it of items) {
    const f = join(dir, "audio", `${it.id}.mp3`);
    if (!existsSync(f)) { console.log(`${aula.id} ${it.id}: SEM ÁUDIO`); problems++; continue; }
    const want = nrm(it.text.replace(/[{}]/g, "")), got = await hear(f);
    const { extra, missing } = diff(want, got);
    // nomes próprios e grafias de som aproximado (dji, eitch...) a transcrição escreve de outro jeito
    const loose = new Set(["juazeiro", "jalim", "allday", "yasmin", "dji", "djei", "eitch", "dâbliu", "gudi", "repare", "curtinho", "telefone", "sua", "vez"]);
    const ex2 = extra, mi2 = missing.filter((w) => !loose.has(w));
    // tolera 1 palavra trocada em fala longa (transcrição erra nome próprio, acento); acusa repetição sempre
    const words = want.split(" ").length, rep = extra.filter((w) => want.split(" ").includes(w) && got.split(" ").filter((x) => x === w).length > want.split(" ").filter((x) => x === w).length);
    if (rep.length || mi2.length > Math.max(0, Math.floor(words / 15)) || ex2.length - (missing.length - mi2.length) > Math.max(0, Math.floor(words / 15))) {
      problems++; console.log(`${aula.id} ${it.id}: ${rep.length ? `REPETIU [${rep.join(", ")}] ` : ""}sobrou [${extra.join(", ")}] faltou [${missing.join(", ")}]\n    texto:  ${want}\n    ouvido: ${got}`);
    }
    // pedaços: uma palavra curta não pode durar mais que ~1,3 s (sinal de repetição ou enrolação)
    const sf = join(dir, "audio", `${it.id}.segs.json`);
    if (existsSync(sf)) for (const s of JSON.parse(readFileSync(sf, "utf8"))) {
      // limite pelo tamanho: ~0,45 s por palavra, mínimo 1,3 s
      const inner = (s.text.trim().match(/^\{([^}]+)\}[.,!?:]*$/) || [])[1], d = s.end - s.start;
      if (inner && d > Math.max(1.3, inner.split(/\s+/).length * 0.45 + 0.3)) { problems++; console.log(`${aula.id} ${it.id}: pedaço "${s.text}" dura ${d.toFixed(2)} s (palavra repetida?)`); }
    }
  }
  console.log(`== ${aula.id} conferida`);
}
console.log(problems ? `${problems} problema(s)` : "nenhum problema");
