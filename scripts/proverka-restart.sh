#!/usr/bin/env bash
# Проверка на надеждността: след срив на услугата Docker я пуска сама отново.
# Пуска се срещу работеща система (след `docker compose up`):  bash scripts/proverka-restart.sh
#
# Какво доказва: процесът на услугата спира → контейнерът се рестартира → става отново здрав.
# Какво НЕ доказва: рестарт при увиснал, но жив процес — Docker Compose не рестартира
# „нездрав“ контейнер (вж. docs/e2/opisanie.md, „Надеждност“).
set -euo pipefail

provali() { echo "ПРОВАЛ: $*" >&2; exit 1; }

KONTEINER=$(docker compose ps -q usluga)
[ -n "$KONTEINER" ] || provali "контейнерът usluga не работи"

PREDI=$(docker inspect -f '{{.RestartCount}}' "$KONTEINER")
echo "1. Рестарти досега: $PREDI. Спирам процеса на услугата отвътре (SIGTERM към PID 1)."
docker compose exec -T usluga node -e "process.kill(1, 'SIGTERM')" || true

echo "2. Чакам до 60 s контейнерът да бъде пуснат отново и да стане здрав."
for _ in $(seq 1 60); do
  SEGA=$(docker inspect -f '{{.RestartCount}}' "$KONTEINER")
  SAST=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$KONTEINER")
  if [ "$SEGA" -gt "$PREDI" ] && [ "$SAST" = "healthy" ]; then
    echo "Рестартиран (рестарти: $SEGA) и здрав."
    break
  fi
  sleep 1
done
[ "$SEGA" -gt "$PREDI" ] || provali "контейнерът не беше рестартиран (рестарти: $SEGA, състояние: $(docker inspect -f '{{.State.Status}}' "$KONTEINER"))"
[ "$SAST" = "healthy" ] || provali "контейнерът е рестартиран, но не е здрав след 60 s ($SAST)"

echo "3. Таблото има здравна проверка и е здраво."
TABLO=$(docker compose ps -q tablo)
TSAST=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}няма проверка{{end}}' "$TABLO")
[ "$TSAST" = "healthy" ] || provali "таблото: $TSAST"
echo "здраво"

echo "ПРОВЕРКАТА МИНА"
