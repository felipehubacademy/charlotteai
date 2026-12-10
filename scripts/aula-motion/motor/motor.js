  // ================= motor genérico (aulas do Pré-Novice a partir do PN02) =================
  // setup(d) recebe de render.mjs: aula (aula.json), cena (cena.json), lines {id:{start,end}}, words, cps, beats (com "at").
  // Tipos de cena: image (imagem 3D + balões + câmera), cards (tipografia), review (revisão), end (cartão final).
  const ESC = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const nrm = (s) => String(s).toLowerCase().replace(/[’']/g, "").replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
  let A, CENA, BEATS, MENT = {};
  const BLOBS = [
    '<i style="width:520px;height:520px;background:#6B4BFF;left:-60px;top:-40px"></i><i style="width:420px;height:420px;background:#DCFF4A;right:-40px;bottom:-60px;opacity:.5"></i><i style="width:360px;height:360px;background:#FF4F8B;right:260px;top:-120px;opacity:.45"></i>',
    '<i style="width:520px;height:520px;background:#FF4F8B;right:-60px;top:-60px;opacity:.6"></i><i style="width:460px;height:460px;background:#6B4BFF;left:-80px;bottom:-80px"></i><i style="width:300px;height:300px;background:#DCFF4A;left:380px;top:-140px;opacity:.4"></i>',
    '<i style="width:520px;height:520px;background:#2BD97C;left:-80px;top:-60px;opacity:.45"></i><i style="width:460px;height:460px;background:#6B4BFF;right:-60px;bottom:-80px"></i><i style="width:300px;height:300px;background:#FF4F8B;left:520px;bottom:-160px;opacity:.4"></i>',
  ];
  const label = (sp) => (sp === "igor" ? "Igor" : A.speakers[sp].name);

  // tempos de cada palavra dita, alinhados ao texto: as falas em {chaves} viram "menções" (início de cada trecho)
  // fala montada em pedaços (voices.mjs): o tempo de cada trecho vem do início do pedaço que o contém
  function segMentions(id) {
    const segs = D.segs[id], line = A.lines.find((l) => l.id === id), res = []; let k = 0;
    for (const m of line.text.matchAll(/\{([^}]+)\}/g)) {
      while (k < segs.length && !segs[k].text.includes(m[0])) k++;
      const sg = segs[Math.min(k, segs.length - 1)], pos = Math.max(0, sg.text.indexOf(m[0])) / Math.max(1, sg.text.length);
      res.push({ text: m[1], key: nrm(m[1]), t: L[id].start + sg.start + (sg.end - sg.start) * pos });
    }
    return res;
  }
  function mentions(id) {
    if (MENT[id]) return MENT[id];
    if (D.segs && D.segs[id]) return (MENT[id] = segMentions(id));
    const line = A.lines.find((l) => l.id === id), ws = D.words[id] || [], dur = L[id].end - L[id].start;
    const toks = ws.map((w) => nrm(w.word));
    const res = []; let ptr = 0, chars = 0;
    const plainLen = line.text.replace(/[{}]/g, "").length;
    const re = /\{([^}]+)\}/g; let m, last = 0;
    while ((m = re.exec(line.text))) {
      chars += line.text.slice(last, m.index).replace(/[{}]/g, "").length; last = m.index + m[0].length;
      const first = nrm(m[1]).split(" ")[0];
      let at = null;
      ptr = Math.max(ptr, Math.floor(toks.length * (chars / plainLen)) - 2);
      for (let j = ptr; j < Math.min(toks.length, ptr + 14); j++) if (toks[j] === first || (first.length > 2 && toks[j].startsWith(first))) { at = j; break; }
      const t = at !== null ? L[id].start + ws[at].start : L[id].start + dur * (chars / plainLen);
      if (at !== null) ptr = at + 1;
      res.push({ text: m[1], key: nrm(m[1]), t });
      chars += m[1].length;
    }
    return (MENT[id] = res);
  }
  // tempos das palavras de uma fala em inglês (para o balão), um por palavra do texto
  function lineWords(id) {
    const line = A.lines.find((l) => l.id === id), toks = line.text.split(/\s+/), ws = D.words[id] || [];
    const s = L[id].start, dur = L[id].end - s;
    if (D.segs && D.segs[id]) {
      const segs = D.segs[id], per = segs.map((g) => g.text.split(/\s+/).length), tot = per.reduce((a, b) => a + b, 0);
      // cada palavra do texto vai para o pedaço correspondente (na ordem), repartindo o tempo do pedaço
      const times = segs.flatMap((g, i) => Array.from({ length: per[i] }, (_, j) => s + g.start + (g.end - g.start) * (j / per[i])));
      return toks.map((_, i) => times[Math.min(Math.round(i * tot / toks.length), times.length - 1)]);
    }
    return toks.map((_, i) => (ws.length === toks.length ? s + ws[i].start : s + dur * (i / toks.length) * 0.85));
  }
  // fim da frase (., ?, !) em que cai o momento x, dentro das falas da cena
  function sentEnd(ids, x) {
    for (const id of ids) {
      if (!L[id] || x < L[id].start - .1 || x > L[id].end + .1) continue;
      const toks = A.lines.find((l) => l.id === id).text.split(/\s+/), tw = lineWords(id);
      let k = tw.findIndex((w) => w >= x - .15); if (k < 0) return L[id].end;
      for (; k < toks.length; k++) if (/[.?!]["”}]*$/.test(toks[k].replace(/[}]/g, ""))) return k + 1 < toks.length ? tw[k + 1] : L[id].end;
      return L[id].end;
    }
    return x + 1.6;
  }
  // primeiro momento em que uma palavra (texto) é dita numa fala
  function wordAt(id, txt) {
    const ws = D.words[id] || [], k = nrm(txt);
    const j = ws.findIndex((w) => (k.length > 2 ? nrm(w.word).startsWith(k) : nrm(w.word) === k));
    if (j >= 0) return L[id].start + ws[j].start;
    // a transcrição grafou diferente ("goodie" por "gudi"): usa a posição da palavra no texto
    const toks = A.lines.find((l) => l.id === id).text.split(/\s+/), ti = toks.findIndex((x) => nrm(x).startsWith(k));
    if (ti < 0 || !ws.length) return L[id].start;
    return L[id].start + ws[Math.min(ws.length - 1, Math.round(ti * ws.length / toks.length))].start;
  }

  window.setup = (d) => {
    D = d; L = d.lines; A = d.aula; CENA = d.cena; BEATS = d.beats; MENT = {};
    const root = $("stage");
    BEATS.forEach((b, i) => {
      const el = document.createElement("div");
      el.className = "layer" + (b.type === "cards" || b.type === "review" ? " type" : "");
      el.id = "L-" + i;
      if (b.type === "image") {
        const im = CENA.images[b.img];
        el.innerHTML = `<img class="img" src="../../../docs/content/aula-motion/${im.src}"><div class="sun"></div><canvas class="dust" width="1280" height="720"></canvas><div class="vig"></div>` +
          (b.title ? `<div id="shade"></div><div id="title"><div class="k">${ESC(A.subtitle)}</div><div class="t"><span class="w">${ESC(A.title)}</span></div></div>` : "");
        b.bubbles = [];
        for (const id of b.lines) {
          const l = A.lines.find((x) => x.id === id);
          if (l.lang !== "en" || !im.heads[l.speaker] || (b.hide || []).includes(id)) continue;
          const bb = document.createElement("div"); bb.className = "bubble" + (l.text.length > 30 ? " long" : ""); el.appendChild(bb);
          bb.innerHTML = bubbleHTML(label(l.speaker), l.text.split(/\s+/), l.pt);
          b.bubbles.push({ el: bb, id, speaker: l.speaker });
        }
        // balões extras (fala em inglês dentro de uma fala em português); um some quando o próximo entra
        b.asks = (b.asks || (b.ask ? [b.ask] : [])).map((a) => {
          const bb = document.createElement("div"); bb.className = "bubble" + (a.side ? " side" : ""); el.appendChild(bb);
          bb.innerHTML = bubbleHTML(label(a.speaker), a.text.split(/\s+/), a.pt || "");
          return { ...a, el: bb };
        });
      } else if (b.type === "cards") {
        const n = b.cards.length, long = Math.max(...b.cards.map((c) => c.en.length));
                const size = n <= 2 ? (long > 10 ? 76 : 120) : n <= 3 ? (long > 14 ? 40 : long > 12 ? 50 : long > 8 ? 64 : 84) : (long > 14 ? 40 : long > 9 ? 48 : 58);
        el.innerHTML = `<div class="blobs">${BLOBS[i % 3]}</div><canvas class="grain" width="640" height="360"></canvas>` +
          (b.heading ? `<div class="mh">${ESC(b.heading)}</div>` : "") +
          `<div class="mc${n > 6 ? " dense" : ""}" style="width:${n <= 3 ? "max-content" : n === 4 ? "860px" : "1180px"};top:${b.heading ? 150 : 110}px">` +
          b.cards.map((c, j) => `<div class="mcard${c.plain ? " plain" : ""}" id="mc-${i}-${j}"><div class="e" style="font-size:${c.size || size}px">${ESC(c.en)}</div>${c.pt ? `<div class="p">${ESC(c.pt)}</div>` : ""}</div>`).join("") + `</div>` +
          (b.tips || []).map((tp, j) => `<div class="mtip" id="mt-${i}-${j}" style="top:${tp.top || 560 + j * 60}px">${tp.html}</div>`).join("");
      } else if (b.type === "review") {
        el.innerHTML = `<div class="blobs">${BLOBS[0]}</div><canvas class="grain" width="640" height="360"></canvas><div id="rv-h">${ESC(b.heading || "Hoje você aprendeu")}</div><div id="rv-wrap">` +
          A.keys.map((k, j) => `<div class="rv" id="rv-${j}"><div class="e">${ESC(k.en)}</div><div class="p">${ESC(k.pt)}</div></div>`).join("") +
          `</div>${b.footer ? `<div id="rv-go">${b.footer}</div>` : ""}`;
      } else if (b.type === "end") {
        el.innerHTML = `<div id="end" style="position:absolute;inset:0"><div class="t">${ESC(b.t || "Agora vamos praticar!")}</div><div class="s">${ESC(b.s || "Pratique as palavras da aula na trilha.")}</div><div class="b">${ESC(b.b || "Praticar as palavras")}</div><img src="../../../branding/logo/queizy-logo-preto.svg"></div>`;
      }
      root.appendChild(el);
    });
    SEQ = BEATS.map((b, i) => ({ id: String(i), at: i === 0 ? -1 : b.at, o: b.o || [640, 360] }));
    BEATS.forEach((b, i) => (R[String(i)] = (t) => RT[b.type](b, i, t)));
    grains();
    return Promise.all([...document.images].map((im) => im.decode().catch(() => {})));
  };

  const blobT = (el, t, s = 1) => { const b = el.querySelector(".blobs"); if (b) b.style.transform = `translate(${Math.sin(t * .3) * 40 * s}px, ${Math.cos(t * .25) * 30}px) rotate(${t * 2 * s}deg)`; };
  const RT = {};

  // ---------- cena com imagem ----------
  RT.image = (b, i, t) => {
    const el = $("L-" + i), im = CENA.images[b.img], H = im.heads;
    const wide = { x: 640, y: 360, s: 1.04 };
    const near = (sp, s = 1.34) => (H[sp] ? { x: H[sp][0], y: H[sp][1] + 80, s } : wide);
    const keys = [[b.at, b.start || wide]];
    for (const id of b.lines) {
      const l = A.lines.find((x) => x.id === id);
      const who = l.lang === "en" ? l.speaker : (b.focus || (l.toCamera ? "charlotte" : null));
      if (CENA.cams && CENA.cams[id]) keys.push([L[id].start - .5, CENA.cams[id], 1.0]);
      else if (who && H[who]) keys.push([L[id].start - .5, near(who, l.lang === "en" ? 1.18 : 1.22), l.lang === "en" ? .8 : 1.6]);
    }
    if (b.end) keys.push([b.endAt, b.end, 4]);
    const c = camAt(t, keys);
    placeImg(el, c, t);
    if (b.title) {
      const titleOut = prog(t, 1.9, 2.4);
      $("shade").style.opacity = .55 * (1 - ease(prog(t, 1.8, 2.6)));
      $("title").style.opacity = 1 - titleOut; $("title").style.transform = `translateY(${-titleOut * 20}px)`;
      $("title").querySelectorAll(".t .w").forEach((s) => { const k = out(prog(t, .3, .75)); s.style.opacity = k; s.style.transform = `translateY(${(1 - k) * 40}px)`; });
      $("title").querySelector(".k").style.opacity = out(prog(t, .1, .5));
    }
    b.bubbles.forEach((bb, j) => {
      const nx = b.bubbles[j + 1];
      const until = Math.min(nx ? L[nx.id].start - .4 : b.next, qFrom(L[bb.id].start));
      bubble(bb.el, t, L[bb.id].start, until, lineWords(bb.id), H[bb.speaker], c);
      // balão à direita da cabeça (para não tapar o que a pessoa segura perto do rosto)
      if ((b.right || []).includes(bb.id) && bb.el.style.opacity > 0) {
        const p = scr(c, H[bb.speaker][0], H[bb.speaker][1]), w = bb.el.offsetWidth, h = bb.el.offsetHeight;
        bb.el.style.left = clamp(p.x + 90 * c.s, 30, 1250 - w) + "px"; bb.el.style.top = clamp(p.y - h / 2, 90, 700 - h) + "px";
        bb.el.style.setProperty("--tx", "40px");
      }
    });
    // o balão sai quando entra o painel da pausa (senão fica atrás dele)
    function qFrom(x) {
      // balão que começa com o painel já na tela não aparece; senão sai quando o painel entra
      if (D.cps.some((cp) => x >= cp.showAt - .3 && x < cp.revealEnd + .45)) return x - 1;
      const q = D.cps.find((cp) => cp.showAt > x - .3); return q ? q.showAt - .15 : 1e9;
    }
    const askFrom = (a) => wordAt(a.line, a.from || a.text.split(/\s+/)[0]);
    b.asks.forEach((a, j) => {
      const from = askFrom(a), until = Math.min(b.asks[j + 1] ? askFrom(b.asks[j + 1]) - .12 : b.next, qFrom(from));
      const ws = a.text.split(/\s+/).map((_, k) => from + k * .28);
      bubble(a.el, t, from, until, ws, H[a.speaker], c, a.side ? "side" : "below");
    });
  };

  // ---------- tipografia: cartões que entram quando a Charlotte diz a palavra ----------
  RT.cards = (b, i, t) => {
    const el = $("L-" + i); blobT(el, t, i % 2 ? -1 : 1);
    const ms = b.lines.flatMap((id) => mentions(id));
    const hits = b.cards.map((c) => ms.filter((m) => [c.en, ...(c.alias || [])].some((x) => nrm(x) === m.key)).map((m) => m.t + (c.shift || 0)));
    // momento em que cada cartão aparece: 1ª menção (ou "at" explícito)
    const first = b.cards.map((c, j) => (c.at ? wordAt(c.at[0], c.at[1]) : hits[j][0] ?? L[b.lines[0]].start + .3 + j * .4));
    const allM = hits.flat().sort((x, y) => x - y);
    const head = el.querySelector(".mh");
    if (head) { const k = out(prog(t, b.at + .3, b.at + .8)); head.style.opacity = k; head.style.transform = `translateX(-50%) translateY(${(1 - k) * 14}px)`; }
    b.cards.forEach((c, j) => {
      const e = $(`mc-${i}-${j}`), a = first[j], k = out(prog(t, a - .3, a + .1));
      const rep = hits[j].slice(1).reduce((s, x) => Math.max(s, 1 + .08 * Math.sin(Math.PI * prog(t, x - .05, x + .45))), 1);
      e.style.opacity = k; e.style.transform = `translateY(${(1 - k) * 40}px) scale(${rep})`;
      // aceso enquanto é a palavra da vez (da menção até a próxima menção de qualquer cartão)
      const on = hits[j].some((x) => { const nx = allM.find((y) => y > x + .05); return t >= x - .05 && t < Math.min(nx ?? 1e9, sentEnd(b.lines, x)) - .05; });
      e.classList.toggle("on", on);
      const p = e.querySelector(".p"); if (p) p.style.opacity = out(prog(t, a + .35, a + .75));
    });
    (b.tips || []).forEach((tp, j) => {
      const e = $(`mt-${i}-${j}`), a = wordAt(tp.at[0], tp.at[1]) - .1;
      // a dica sai antes de uma pausa nesta cena (para não ficar atrás da pergunta)
      const cp = D.cps.find((c) => c.showAt > a && c.showAt < b.next);
      const k = out(prog(t, a, a + .4)) * (cp ? 1 - prog(t, cp.showAt - .4, cp.showAt) : 1);
      e.style.opacity = k; e.style.transform = `translateX(-50%) translateY(${(1 - k) * 14}px)`;
    });
  };

  // ---------- revisão: as palavras do dia acendem quando ditas ----------
  RT.review = (b, i, t) => {
    const el = $("L-" + i); blobT(el, t);
    const id = b.line, ms = mentions(id);
    $("rv-h").style.opacity = out(prog(t, b.at + .2, b.at + .6));
    const tt = A.keys.map((k) => ms.find((m) => m.key === nrm(k.en) || (nrm(k.en).length > 2 && m.key.length > 2 && (m.key.startsWith(nrm(k.en)) || nrm(k.en).startsWith(m.key))))?.t ?? L[id].start);
    A.keys.forEach((k, j) => {
      const e = $("rv-" + j), a = tt[j], kk = out(prog(t, a - .2, a + .2));
      e.style.opacity = kk; e.style.transform = `translateY(${(1 - kk) * 30}px) scale(${lerp(.92, 1, kk)})`;
      const nx = tt.filter((x) => x > a + .05).sort((x, y) => x - y)[0];
      e.classList.toggle("on", t >= a - .1 && t < (nx ?? a + 1.2) - .1);
    });
    const go = $("rv-go");
    if (go) {
      const sg = D.segs && D.segs[id];
      const a = sg ? L[id].start + sg[sg.length - 1].start + (/agora vamos/i.test(sg[sg.length - 1].text) ? (sg[sg.length - 1].end - sg[sg.length - 1].start) * Math.max(0, sg[sg.length - 1].text.toLowerCase().indexOf("agora vamos")) / sg[sg.length - 1].text.length : 0) : wordAt(id, "agora");
      const gk = out(prog(t, a - .1, a + .3)); go.style.opacity = gk; go.style.transform = `translateX(-50%) translateY(${(1 - gk) * 16}px)`;
    }
  };

  RT.end = (b, i, t) => {
    const s = (sel, a, dy = 24) => { const e = $("L-" + i).querySelector(sel), k = out(prog(t, a, a + .45)); e.style.opacity = k; e.style.transform = `translateX(-50%) translateY(${(1 - k) * dy}px)`; };
    s("#end .t", b.at + .3); s("#end .s", b.at + .6); s("#end .b", b.at + .9); s("#end img", b.at + 1.1, 10);
  };

  // ---------- narradora: a Charlotte em português (fora dos balões) e nas pausas ----------
  function narrator(t) {
    let k = 0;
    for (const l of A.lines) if (l.speaker === "charlotte" && l.lang !== "en") k = Math.max(k, prog(t, L[l.id].start - .4, L[l.id].start) * (1 - prog(t, L[l.id].end + .3, L[l.id].end + .6)));
    for (const c of D.cps) if (t >= c.showAt && t < c.revealEnd + .3) k = 1;
    if (t < 2.6) k = 0;
    $("narr").style.opacity = k; $("narr").style.transform = `translateY(${(1 - out(k)) * 12}px)`;
  }

  window.seek = (t) => {
    let i = 0; for (let j = 0; j < SEQ.length; j++) if (t >= SEQ[j].at) i = j;
    const cur = SEQ[i], prev = SEQ[i - 1];
    const sameImg = i > 0 && BEATS[i].img && BEATS[i].img === BEATS[i - 1].img;
    const k = i > 0 && !sameImg ? ease(prog(t, cur.at, cur.at + .7)) : 1;
    document.querySelectorAll(".layer").forEach((e) => { e.style.display = "none"; e.style.clipPath = "none"; e.style.zIndex = 0; });
    if (prev && k < 1) { $("L-" + prev.id).style.display = "block"; $("L-" + prev.id).style.zIndex = 1; R[prev.id](t); }
    const el = $("L-" + cur.id);
    el.style.display = "block"; el.style.zIndex = 2;
    if (k < 1) el.style.clipPath = `circle(${1500 * k}px at ${cur.o[0]}px ${cur.o[1]}px)`;
    R[cur.id](t);
    const ring = $("ring"); ring.setAttribute("cx", cur.o[0]); ring.setAttribute("cy", cur.o[1]); ring.setAttribute("r", 1500 * k); ring.setAttribute("opacity", k > 0 && k < 1 ? 1 : 0);
    question(t); narrator(t);
    const isEnd = BEATS[i].type === "end";
    $("logo").style.opacity = isEnd ? 1 - k : 1;
  };

  // ---------- pergunta (substitui a do piloto): opções em ordem fixa embaralhada e entrando juntas ----------
  function question(t) {
    const idx = D.cps.findIndex((c) => t >= (c.saysTurn ? Math.min(c.showAt, c.turnAt) : c.showAt) - .2 && t < c.revealEnd + .45), cp = D.cps[idx];
    $("q").style.opacity = 0; $("turn").style.opacity = 0;
    if (!cp) return;
    if (qFor !== cp.id) {
      qFor = cp.id;
      // posição da resposta: varia e nunca repete a da pausa anterior (vale também para pausas com 2 opções)
      const P = []; D.cps.forEach((c, q) => { let p = [1, 2, 0, 2, 1, 0][q % 6] % c.options.length; if (q && p === P[q - 1]) p = (p + 1) % c.options.length; P.push(p); });
      const others = cp.options.filter((o) => o !== cp.answer), pos = P[idx];
      const opts = [...others]; opts.splice(pos, 0, cp.answer);
      $("q").querySelector(".h").innerHTML = (cp.mode === "speak" ? MIC : "") + `<span>${cp.question.replace(/"([^"]+)"/g, "“$1”")}</span>`;
      $("q").querySelector(".opts").innerHTML = opts.map((o) => `<div class="o" data-ok="${o === cp.answer ? 1 : 0}"><span>${o}</span></div>`).join("");
    }
    const k = out(prog(t, cp.showAt - .2, cp.showAt + .25)) * (1 - prog(t, cp.revealEnd + .1, cp.revealEnd + .4));
    // pergunta em coluna à direita quando o objeto da pergunta fica embaixo (cena.json "qSide": ["cp3"])
    const side = (CENA.qSide || []).includes(cp.id); $("q").classList.toggle("side", side);
    $("q").style.opacity = k; $("q").style.transform = side ? `translateY(${(1 - k) * 30}px)` : `translateX(-50%) translateY(${(1 - k) * 30}px)`;
    $("q").querySelectorAll(".o").forEach((o) => {
      const ok = out(prog(t, cp.showAt + .15, cp.showAt + .5)); o.style.opacity = ok; o.style.transform = `translateY(${(1 - ok) * 12}px)`;
      const rev = o.dataset.ok === "1" && t >= cp.at + .1;
      o.classList.toggle("ok", rev);
      if (rev && !o.querySelector("svg")) o.insertAdjacentHTML("afterbegin", CHECK); if (!rev) o.querySelector("svg")?.remove();
      if (!rev && t >= cp.at + .1) o.style.opacity = ok * .4;
    });
    // "Sua vez!" entra quando a Charlotte diz "Sua vez", antes da pergunta
    const tIn = cp.saysTurn ? cp.turnAt : cp.showAt;
    const tk = out(prog(t, tIn, tIn + .3)) * (1 - prog(t, cp.revealEnd + .1, cp.revealEnd + .4));
    $("turn").style.opacity = tk; $("turn").style.transform = `rotate(-4deg) translateY(${(1 - tk) * -16}px)`;
  }
