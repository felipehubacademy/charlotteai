#!/usr/bin/env python3
# Confere se o que aparece na tela bate com o que a Charlotte fala (pergunta da pausa, cartões, revisão, rodapé).
#   python3 scripts/aula-motion/motor/checar.py pre-novice-02 [...]
import json, re, sys, unicodedata
def n(s): return re.sub(r"\s+"," ",re.sub(r"[^\w ]"," ",s.lower().replace("’","'").replace("'",""))).strip()
def strip_lead(s): return re.sub(r"^(sua vez( de novo)?!|agora é com você!|agora,? a nossa conversa\.)\s*","",s.strip(),flags=re.I)
for id_ in sys.argv[1:]:
    D=f"docs/content/aula-motion/{id_}"; a=json.load(open(f"{D}/aula.json")); c=json.load(open(f"{D}/cena.json"))
    L={l["id"]:l for l in a["lines"]}; out=[]
    import os
    for l in a["lines"]:
        f=f"{D}/audio/{l['id']}" + (".segs.json" if l.get("segments") else ".words.json")
        if not os.path.exists(f): out.append(f"TEMPOS faltando: {f} (rode palavras.mjs)")
    ment=lambda i: [m for m in re.findall(r"\{([^}]+)\}",L[i]["text"])]
    for l in a["lines"]:
        if l.get("checkpoint"):
            cp=[x for x in a["checkpoints"] if x["id"]==l["checkpoint"]][0]
            spoken=n(strip_lead(l["text"].replace("{","").replace("}","")))
            q=n(cp["question"].replace(" Toque no microfone e fale.",""))
            if q not in spoken and spoken not in q: out.append(f"PERGUNTA {cp['id']}: fala='{l['text']}' | tela='{cp['question']}'")
    for b in c["beats"]:
        if b["type"]=="cards":
            for i in b["lines"]:
                if L[i].get("checkpoint"): out.append(f"PAUSA {L[i]['checkpoint']} dentro de uma tela de cartões ({i}): um cartão aceso pode entregar a resposta")
            ms=[n(m) for i in b["lines"] for m in ment(i)]
            for card in b["cards"]:
                keys=[n(card["en"])]+[n(x) for x in card.get("alias",[])]
                if not any(k in ms for k in keys): out.append(f"CARTÃO sem fala: '{card['en']}' ({b['lines']})")
        for tp in b.get("tips",[]):
            if n(tp["at"][1]) not in n(L[tp["at"][0]]["text"]).split(" "): out.append(f"DICA ancorada em palavra que não está na fala: {tp['at']}")
        for card in b.get("cards",[]):
            if card.get("at") and n(card["at"][1]) not in n(L[card["at"][0]]["text"]).split(" "): out.append(f"CARTÃO ancorado em palavra que não está na fala: {card['at']}")
        if b["type"]=="review":
            ms=[n(m) for m in ment(b["line"])]
            for k in a["keys"]:
                if n(k["en"]) not in ms: out.append(f"REVISÃO: tela '{k['en']}' não é dito igual (fala: {ment(b['line'])})")
            for m in ment(b["line"]):
                if m and n(m) not in [n(k["en"]) for k in a["keys"]]: out.append(f"REVISÃO: fala '{m}' sem cartão igual")
            if b.get("footer"):
                f=n(re.sub(r"<[^>]+>","",b["footer"])); spoken=n(L[b["line"]]["text"].replace("{","").replace("}",""))
                if f not in spoken: out.append(f"RODAPÉ: tela '{re.sub(r'<[^>]+>','',b['footer'])}' não está na fala")
    print(f"== {id_}: {'ok' if not out else str(len(out))+' diferença(s)'}"); [print("  "+o) for o in out]
