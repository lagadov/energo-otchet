#!/usr/bin/env bash
# Проверка на поправките от ADR-0005 срещу работеща система (след `docker compose up`):
#   П-11: електромерът (simulator) и таблото не достигат базата; услугата — да.
#   E1/S3: базата и услугата отказват да тръгнат с примерна, къса или забранена парола.
# Пуска се:  bash scripts/proverka-izolaciya.sh
set -euo pipefail

provali() { echo "ПРОВАЛ: $*" >&2; exit 1; }

echo "1. Електромерът (simulator) не трябва да достига базата."
# а) По устройство: в кои мрежи е контейнерът. Не трябва да е във vatreshna.
MREZHI=$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' \
  "$(docker compose ps -q simulator)")
echo "   мрежи на електромера: $MREZHI"
[[ "$MREZHI" != *vatreshna* ]] || provali "електромерът е във вътрешната мрежа"
# б) На дело: първо името, после порта. Изход „недостъпна: ENOTFOUND“ означава, че електромерът
#    дори не може да намери базата по име. Изтекло време без отговор не доказва нищо, затова
#    търсенето на името и свързването се проверяват отделно.
IZHOD=$(docker compose exec -T simulator node -e "
  require('dns').lookup('baza', (e, adres) => {
    if (e) { console.log('недостъпна: ' + e.code); process.exit(0); }
    const s = require('net').connect(5432, adres);
    s.setTimeout(5000, () => { console.log('името е намерено (' + adres + '), портът не отговаря'); process.exit(0); });
    s.on('connect', () => { console.log('ДОСТЪПНА на ' + adres); process.exit(0); });
    s.on('error', (x) => { console.log('недостъпна: ' + x.code); process.exit(0); });
  });
")
echo "   $IZHOD"
[[ "$IZHOD" == недостъпна* ]] || provali "електромерът намира базата ($IZHOD)"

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

# Дълга парола, която минава правилото за 16 знака, но съдържа дума от списъка
# baza/zabraneni-paroli.txt. И двете проверки четат един и същи файл, затова и двете трябва
# да откажат — така се хваща разминаване между тях.
SLABA="Energo-Otchet-dalga-parola-2026"

echo "6. Базата отказва дълга парола със забранена дума."
if IZHOD=$(docker compose run --rm --no-deps -e APP_DB_PASSWORD="$SLABA" baza 2>&1); then
  provali "базата тръгна със забранена дума в паролата"
fi
echo "   $(echo "$IZHOD" | grep -m1 'не тръгва' || echo "$IZHOD" | tail -1)"
[[ "$IZHOD" == *"забранени пароли"* ]] || provali "базата отказа, но без очакваното съобщение"
[[ "$IZHOD" != *"$SLABA"* ]] || provali "съобщението издава паролата"

echo "7. Услугата отказва дълга парола със забранена дума."
if IZHOD=$(docker compose run --rm --no-deps \
    -e DATABASE_URL="postgres://energo_app:${SLABA}@baza:5432/energo" usluga 2>&1); then
  provali "услугата тръгна със забранена дума в паролата"
fi
echo "   $(echo "$IZHOD" | grep -m1 'не тръгва' || echo "$IZHOD" | tail -1)"
[[ "$IZHOD" == *"забранени пароли"* ]] || provali "услугата отказа, но без очакваното съобщение"
[[ "$IZHOD" != *"$SLABA"* ]] || provali "съобщението издава паролата"

echo "ПРОВЕРКАТА МИНА"
