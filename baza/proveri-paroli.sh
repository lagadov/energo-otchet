#!/bin/sh
# Безопасно поведение при отказ (E1, S3 в docs/e2/stride.md; ADR-0005):
# базата не тръгва с празни, къси или слаби пароли. Проверката е преди входната точка
# на образа и се изпълнява при всяко пускане, не само при първото създаване на базата.
# Съобщенията никога не съдържат паролата, нито коя забранена дума е съвпаднала.
MIN=16
SPISAK=${ZABRANENI_PAROLI:-/etc/energo/zabraneni-paroli.txt}
# Без списъка не тръгваме: липсваща проверка не бива да изглежда като минала проверка.
if [ ! -r "$SPISAK" ]; then
  echo "Базата не тръгва: липсва списъкът със забранени пароли ($SPISAK)." >&2
  exit 1
fi
for IME in POSTGRES_PASSWORD APP_DB_PASSWORD; do
  eval "STOINOST=\${$IME:-}"
  if [ "${#STOINOST}" -lt "$MIN" ]; then
    echo "Базата не тръгва: $IME липсва или е по-къса от $MIN знака." >&2
    exit 1
  fi
  MALKI=$(printf '%s' "$STOINOST" | tr '[:upper:]' '[:lower:]')
  while IFS= read -r DUMA || [ -n "$DUMA" ]; do
    DUMA=$(printf '%s' "$DUMA" | tr -d '\r' | tr '[:upper:]' '[:lower:]')
    case "$DUMA" in ''|'#'*) continue ;; esac
    case "$MALKI" in
      *"$DUMA"*)
        echo "Базата не тръгва: $IME съдържа дума от списъка със забранени пароли." >&2
        exit 1 ;;
    esac
  done < "$SPISAK"
done
exec docker-entrypoint.sh "$@"
