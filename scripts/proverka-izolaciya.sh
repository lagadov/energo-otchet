#!/usr/bin/env bash
# Проверка на поправките от ADR-0005 срещу работеща система (след `docker compose up`):
#   П-11: електромерът (simulator) и таблото не достигат базата; услугата — да.
#   E1/S3: базата и услугата отказват да тръгнат с примерна или къса парола.
# Пуска се:  bash scripts/proverka-izolaciya.sh
set -euo pipefail

provali() { echo "ПРОВАЛ: $*" >&2; exit 1; }

echo "1. Електромерът (simulator) не трябва да достига базата."
IZHOD=$(docker compose exec -T simulator node -e "
  const s = require('net').connect(5432, 'baza');
  s.setTimeout(3000, () => { console.log('ВРЕМЕТО ИЗТЕЧЕ'); process.exit(0); });
  s.on('connect', () => { console.log('ДОСТЪПНА'); process.exit(0); });
  s.on('error', (e) => { console.log('недостъпна: ' + e.code); process.exit(0); });
")
echo "   $IZHOD"
[[ "$IZHOD" == недостъпна* ]] || provali "електромерът достига базата ($IZHOD)"

echo "2. Таблото не трябва да достига базата."
IZHOD=$(docker compose exec -T tablo wget -T 3 -qO- http://baza:5432/ 2>&1 || true)
echo "   $IZHOD"
[[ "$IZHOD" == *"bad address"* ]] || provali "таблото достига базата ($IZHOD)"

echo "3. Услугата достига базата (здравната ѝ проверка пита базата)."
curl -fsS http://localhost:3000/health || provali "услугата не е здрава"
echo

echo "4. Базата отказва да тръгне с примерната парола."
if IZHOD=$(docker compose run --rm --no-deps -e POSTGRES_PASSWORD=SMENI_ME baza 2>&1); then
  provali "базата тръгна с примерната парола"
fi
echo "   $(echo "$IZHOD" | grep -m1 'не тръгва' || echo "$IZHOD" | tail -1)"
[[ "$IZHOD" == *"не тръгва"* ]] || provali "базата отказа, но без очакваното съобщение"

echo "5. Услугата отказва да тръгне с примерна парола към базата."
if IZHOD=$(docker compose run --rm --no-deps \
    -e DATABASE_URL=postgres://energo_app:SMENI_ME@baza:5432/energo usluga 2>&1); then
  provali "услугата тръгна с примерната парола"
fi
echo "   $(echo "$IZHOD" | grep -m1 'не тръгва' || echo "$IZHOD" | tail -1)"
[[ "$IZHOD" == *"не тръгва"* ]] || provali "услугата отказа, но без очакваното съобщение"

echo "ПРОВЕРКАТА МИНА"
