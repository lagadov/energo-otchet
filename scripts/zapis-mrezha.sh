#!/usr/bin/env bash
# Машинен запис „какво действително слуша по мрежата“ (Е2, задача 1; 2.8-9, стъпка 1).
# Пуска се срещу работеща система, в Git Bash, не в PowerShell (иначе записът е UTF-16):
#   bash scripts/zapis-mrezha.sh > docs/e2/mrezha-izhod-<дата>.txt
set -uo pipefail

echo "# Запис на мрежата, $(date '+%Y-%m-%d %H:%M')"
echo
echo "## docker compose ps"
docker compose ps
for USLUGA in baza usluga simulator tablo; do
  echo
  echo "## docker compose exec $USLUGA netstat -tln"
  docker compose exec -T "$USLUGA" netstat -tln 2>&1
done
echo
echo "## docker network ls"
docker network ls
echo
echo "## В кои мрежи е всеки контейнер"
for USLUGA in baza usluga simulator tablo; do
  ID=$(docker compose ps -q "$USLUGA")
  echo "$USLUGA: $(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$ID")"
done
echo
echo "## Вътрешна ли е мрежата (internal = без изход навън)"
for M in $(docker network ls --filter "label=com.docker.compose.project=energo-otchet" --format '{{.Name}}'); do
  echo "$M: internal=$(docker network inspect -f '{{.Internal}}' "$M")"
done
