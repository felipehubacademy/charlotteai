#!/usr/bin/env node
// Confere se cada trecho em inglês ({chaves}) e cada fala em inglês foi DITO em inglês no áudio guardado.
//   node scripts/aula-motion/verificar-voz.mjs docs/content/aula-motion/pre-novice-06 [...]
// Transcreve cada áudio pedindo números por extenso na língua falada (senão "one" e "um" viram "1" e o erro passa).
// Custo: centavos por aula.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"]).toString().trim();
const KEY = (readFileSync(resolve(common, "../.env.local"), "utf8").match(/^OPENAI_API_KEY=(.*)$/m) || [])[1]?.trim().replace(/^"|"$/g, "");
const nrm = (s) => s.toLowerCase().replace(/[’']/g, "").replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
const PROMPT = "Transcreva exatamente o que foi dito, misturando português e inglês. Escreva TODOS os números e letras soletradas por extenso, na língua em que foram falados (ex.: four, quatro; ee, i).";
let bad = 0;
for (const dir of process.argv.slice(2)) {
  const aula = JSON.parse(readFileSync(join(dir, "aula.json"), "utf8"));
  const items = [...aula.lines.map((l) => ({ id: l.id, text: l.text, en: l.lang === "en" })),
    ...aula.checkpoints.flatMap((c) => Object.values(c.feedback).map((f) => ({ id: f.id, text: f.text, en: false })))];
  for (const it of items) {
    const want = it.en ? [it.text] : [...it.text.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
    if (!want.length) continue;
    const fd = new FormData();
    fd.append("file", new Blob([readFileSync(join(dir, "audio", `${it.id}.mp3`))], { type: "audio/mpeg" }), `${it.id}.mp3`);
    fd.append("model", "gpt-4o-transcribe"); fd.append("prompt", PROMPT);
    const r = await fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${KEY}` }, body: fd });
    const heard = nrm((await r.json()).text || "");
    const H = heard.split(" "), alias = { zero: ["oh"], oh: ["o", "zero"], ok: ["okay"], brazil: ["brasil"], juazeiro: ["*"],
      a: ["ay", "ei"], e: ["ee", "i"], i: ["eye", "ai"], g: ["jee", "gee", "ji"], j: ["jay"], h: ["aitch", "eitch"], r: ["ar"], w: ["double"], y: ["why"], o: ["oh", "ou", "zero"] };
    const miss = want.filter((w) => !nrm(w).split(" ").every((tok) => H.includes(tok) || (alias[tok] || []).some((x) => x === "*" || H.includes(x))));
    if (miss.length) { bad++; console.log(`${aula.id} ${it.id}: faltou em inglês: ${miss.join(" | ")}\n    ouvido: ${heard}`); }
  }
  console.log(`${aula.id}: conferido`);
}
console.log(bad ? `${bad} fala(s) com problema` : "tudo dito em inglês onde devia");
