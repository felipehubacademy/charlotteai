#!/usr/bin/env python3
# Monta motor/aula.html: CSS e utilitários do piloto (novice-01/aula.html) + motor.css + motor.js.
#   python3 scripts/aula-motion/motor/montar.py
# Serve a todas as aulas do Pré-Novice a partir do PN02 (o conteúdo vem de <aula>/aula.json + cena.json).
import os, re
D = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(D, '../novice-01/aula.html')).read()
css = src[src.index('<style>') + 7:src.index('</style>')]
helpers = src[src.index('<script>') + 8:src.index('  // pontos das cabeças')]
helpers += src[src.index('  // ---------- texturas'):src.index('  window.setup = (d) => {')]
helpers = re.sub(r"\n    const c = \$\(\"stars\"\).*?\n", "\n", helpers)
helpers = helpers.replace('    for (let i = 0; i < 110; i++)', '    if (0) for (let i = 0; i < 110; i++)')
mid = src[src.index('  // ---------- câmera das cenas com imagem'):src.index('  R.street = (t) => {')]
q = src[src.index('  // ---------- pergunta'):src.index('  // ---------- narradora')]
head = '''<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<!-- Motor das aulas em motion (horizontal 1280x720): imagem 3D + balões, tipografia em cartões, revisão, pausas.
     Gerado por motor/montar.py (não edite aqui: edite motor.css e motor.js). render.mjs chama setup(data) e seek(t). -->
'''
body = '''<div id="stage"></div>
<div id="turn">Sua vez!</div>
<div id="q"><div class="h"></div><div class="opts"></div></div>
<div id="narr"><div class="av"><img src="../../../apps/mobile/assets/charlotte-bust.png"></div><div><div class="n">Charlotte</div><div class="s">sua tutora</div></div></div>
<img id="logo" src="../../../branding/logo/queizy-logo-branco.svg">
<svg id="mask" width="1280" height="720"><circle id="ring" cx="640" cy="360" r="0" fill="none" stroke="#DCFF4A" stroke-width="10"/></svg>
'''
js = open(os.path.join(D, 'motor.js')).read()
open(os.path.join(D, 'aula.html'), 'w').write(head + '<style>' + css + open(os.path.join(D, 'motor.css')).read() + '</style></head>\n<body>\n' + body + '<script>\n' + helpers + mid + q + js + '</script>\n</body></html>\n')
print('ok', os.path.join(D, 'aula.html'))
