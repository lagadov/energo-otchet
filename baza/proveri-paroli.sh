#!/bin/sh
# Безопасно поведение при отказ (E1, S3 в docs/e2/stride.md; ADR-0005):
# базата не тръгва с празни, къси, забранени или еднакви пароли. Проверката е преди входната
# точка на образа и се изпълнява при всяко пускане, не само при първото създаване на базата.
# Съобщенията никога не съдържат паролата, нито кой ред от списъка е съвпаднал.
MIN=16
SPISAK=${ZABRANENI_PAROLI:-/etc/energo/zabraneni-paroli.txt}

# Без списъка не тръгваме: липсваща проверка не бива да изглежда като минала. Директория или
# празен файл също не са списък — Docker създава директория, ако монтираният файл липсва.
if [ ! -f "$SPISAK" ] || [ ! -r "$SPISAK" ]; then
  echo "Базата не тръгва: липсва списъкът със забранени пароли ($SPISAK)." >&2
  exit 1
fi
if ! tr -d '\r' < "$SPISAK" | grep -qv -e '^[[:space:]]*$' -e '^[[:space:]]*#'; then
  echo "Базата не тръгва: списъкът със забранени пароли е празен ($SPISAK)." >&2
  exit 1
fi

for IME in POSTGRES_PASSWORD APP_DB_PASSWORD; do
  eval "STOINOST=\${$IME:-}"
  if [ "${#STOINOST}" -lt "$MIN" ]; then
    echo "Базата не тръгва: $IME липсва или е по-къса от $MIN знака." >&2
    exit 1
  fi
  MALKI=$(printf '%s' "$STOINOST" | tr '[:upper:]' '[:lower:]')
  while IFS= read -r RED || [ -n "$RED" ]; do
    RED=$(printf '%s' "$RED" | tr -d '\r' | tr '[:upper:]' '[:lower:]')
    case "$RED" in ''|'#'*) continue ;; esac
    if [ "$MALKI" = "$RED" ]; then
      echo "Базата не тръгва: $IME е в списъка със забранени пароли." >&2
      exit 1
    fi
  done < "$SPISAK"
done

# Минимална привилегия: услугата знае само своята парола. Ако е същата като на
# суперпотребителя, пробив в услугата дава и пълните права над базата (находка 5).
if [ "$POSTGRES_PASSWORD" = "$APP_DB_PASSWORD" ]; then
  echo "Базата не тръгва: POSTGRES_PASSWORD и APP_DB_PASSWORD са еднакви." >&2
  exit 1
fi
exec docker-entrypoint.sh "$@"
