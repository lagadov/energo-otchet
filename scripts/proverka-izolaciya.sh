#!/usr/bin/env bash
# Проверка на поправките от ADR-0005 срещу работеща система (след `docker compose up`):
#   П-11: електромерът (simulator) и таблото не достигат базата; услугата — да.
#   E1/S3: базата и услугата отказват да тръгнат с примерна, къса или забранена парола.
# Пуска се:  bash scripts/proverka-izolaciya.sh
set -euo pipefail

provali() { echo "ПРОВАЛ: $*" >&2; exit 1; }

mrezhi() {
  docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$(docker compose ps -q "$1")"
}

echo "0. Устройство на мрежите: вътрешната е без изход навън, и всеки контейнер е където трябва."
VATRESHNA=$(mrezhi baza | tr ' ' '\n' | grep '_vatreshna$' || true)
[ -n "$VATRESHNA" ] || provali "няма вътрешна мрежа"
[ "$(docker network inspect -f '{{.Internal}}' "$VATRESHNA")" = "true" ] || provali "вътрешната мрежа не е internal"
echo "   vatreshna: internal=true"
for RED in "baza:vatreshna:vanshna" "usluga:vatreshna vanshna:" "simulator:vanshna:vatreshna" "tablo:vanshna:vatreshna"; do
  IFS=: read -r KONT TRYABVA NE <<< "$RED"
  M=$(mrezhi "$KONT")
  echo "   $KONT: $M"
  for X in $TRYABVA; do [[ "$M" == *"_$X"* ]] || provali "$KONT не е в $X"; done
  for X in $NE; do [[ "$M" != *"_$X"* ]] || provali "$KONT е в $X"; done
done

echo "1. Електромерът (simulator) не трябва да достига базата."
# а) По име. DNS на Docker не дава адреса на базата в мрежа, в която тя не е. Отговорът е
#    ENOTFOUND или EAI_AGAIN — второто, когато Docker препрати името към DNS на машината
#    (така е в GitHub Actions). И двата значат „няма адрес“; провал е само намерен адрес.
IZHOD=$(docker compose exec -T simulator node -e "
  require('dns').lookup('baza', (e, adres) => {
    console.log(e ? 'няма адрес: ' + e.code : 'НАМЕРЕН АДРЕС ' + adres);
  });
")
echo "   по име: $IZHOD"
[[ "$IZHOD" == "няма адрес: "* ]] || provali "електромерът намира базата по име ($IZHOD)"
# б) По адрес — по-силното доказателство, защото не зависи от DNS: дори с истинския адрес на
#    базата електромерът не може да се свърже. Достъпна база отговаря за милисекунди, затова
#    5 s без връзка тук означава „няма път“, не „бавна мрежа“ (находка 25 от прегледа на Codex).
BAZA_IP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$(docker compose ps -q baza)")
IZHOD=$(docker compose exec -T simulator node -e "
  const s = require('net').connect(5432, '$BAZA_IP');
  s.setTimeout(5000, () => { console.log('няма връзка: 5 s без отговор'); process.exit(0); });
  s.on('connect', () => { console.log('ДОСТЪПНА'); process.exit(0); });
  s.on('error', (x) => { console.log('няма връзка: ' + x.code); process.exit(0); });
")
echo "   по адрес $BAZA_IP: $IZHOD"
[[ "$IZHOD" == "няма връзка: "* ]] || provali "електромерът се свързва с базата по адрес ($IZHOD)"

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
SLABA="Energo-Otchet-Parola"  # ред от списъка, с главни букви

echo "6. Базата отказва парола от списъка със забранени."
if IZHOD=$(docker compose run --rm --no-deps -e APP_DB_PASSWORD="$SLABA" baza 2>&1); then
  provali "базата тръгна със забранена парола"
fi
echo "   $(echo "$IZHOD" | grep -m1 'не тръгва' || echo "$IZHOD" | tail -1)"
[[ "$IZHOD" == *"забранени пароли"* ]] || provali "базата отказа, но без очакваното съобщение"
[[ "$IZHOD" != *"$SLABA"* ]] || provali "съобщението издава паролата"

echo "7. Услугата отказва парола от списъка със забранени."
if IZHOD=$(docker compose run --rm --no-deps \
    -e DATABASE_URL="postgres://energo_app:${SLABA}@baza:5432/energo" usluga 2>&1); then
  provali "услугата тръгна със забранена парола"
fi
echo "   $(echo "$IZHOD" | grep -m1 'не тръгва' || echo "$IZHOD" | tail -1)"
[[ "$IZHOD" == *"забранени пароли"* ]] || provali "услугата отказа, но без очакваното съобщение"
[[ "$IZHOD" != *"$SLABA"* ]] || provali "съобщението издава паролата"

# Находки 1 и 4 от прегледа на Codex: невалиден адрес не бива да отпечатва паролата, а
# парола в параметъра ?password= не бива да заобикаля проверката.
TAINA_V_ADRESA="MyTestOnlyABCXYZ/250000"
echo "8. Невалиден DATABASE_URL: услугата отказва, без да покаже паролата."
if IZHOD=$(docker compose run --rm --no-deps \
    -e DATABASE_URL="postgres://energo_app:${TAINA_V_ADRESA}@baza:5432/energo" usluga 2>&1); then
  provali "услугата тръгна с невалиден адрес"
fi
echo "   $(echo "$IZHOD" | grep -m1 'не тръгва' || echo "$IZHOD" | tail -1)"
[[ "$IZHOD" == *"не тръгва"* ]] || provali "услугата отказа, но без очакваното съобщение"
[[ "$IZHOD" != *"$TAINA_V_ADRESA"* ]] || provali "съобщението издава паролата"

echo "9. Парола в параметъра ?password= се отказва."
if IZHOD=$(docker compose run --rm --no-deps \
    -e DATABASE_URL="postgres://energo_app:$(openssl rand -hex 16)@baza:5432/energo?password=kratka" usluga 2>&1); then
  provali "услугата тръгна с парола в параметъра"
fi
echo "   $(echo "$IZHOD" | grep -m1 'не тръгва' || echo "$IZHOD" | tail -1)"
[[ "$IZHOD" == *"?password="* ]] || provali "услугата отказа, но без очакваното съобщение"

echo "ПРОВЕРКАТА МИНА"
