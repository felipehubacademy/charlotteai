#!/usr/bin/env bash
# Diz se há mudança em apps/mobile para publicar por OTA. Rodar dentro de apps/mobile, com o EAS CLI pronto.
# A mensagem de cada OTA leva o commit ("OTA [abc1234]: ..."); sem mudança em apps/mobile desde ele, não publica.
# Saídas em GITHUB_OUTPUT: publish (true ou false) e msg (mensagem da OTA).
# Rodada manual (workflow_dispatch) ou última OTA desconhecida: publica.
set -euo pipefail

LAST=$(eas update:list --branch production --limit 1 --json --non-interactive 2>/dev/null \
  | python3 -c "import json,sys,re; d=json.load(sys.stdin); g=d.get('currentPage', d); m=re.search(r'OTA \[([0-9a-f]{7,40})\]', (g[0].get('message') or '') if g else ''); print(m.group(1) if m else '')" || true)
echo "Última OTA: ${LAST:-desconhecida}"

KNOWN=false
if [ -n "$LAST" ] && git cat-file -e "$LAST^{commit}" 2>/dev/null; then KNOWN=true; fi

if [ "${GITHUB_EVENT_NAME:-}" = "schedule" ] && [ "$KNOWN" = true ] && git diff --quiet "$LAST" HEAD -- .; then
  echo "Nada mudou em apps/mobile desde a última OTA."
  echo "publish=false" >> "$GITHUB_OUTPUT"
  exit 0
fi

N=1
if [ "$KNOWN" = true ]; then N=$(git rev-list --count "$LAST"..HEAD -- .); fi
SUBJ=$(git log -1 --format=%s -- . | cut -c1-80)
echo "Há o que publicar: ${N} mudança(s)."
echo "publish=true" >> "$GITHUB_OUTPUT"
echo "msg=OTA [$(git rev-parse --short=7 HEAD)]: ${N} mudança(s), última: ${SUBJ}" >> "$GITHUB_OUTPUT"
