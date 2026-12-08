#!/bin/sh
# Безопасно поведение при отказ (E1, S3 в docs/e2/stride.md; ADR-0005):
# базата не тръгва с празни, къси или примерни пароли. Проверката е преди входната точка
# на образа и се изпълнява при всяко пускане, не само при първото създаване на базата.
MIN=16
for IME in POSTGRES_PASSWORD APP_DB_PASSWORD; do
  eval "STOINOST=\${$IME:-}"
  if [ "${#STOINOST}" -lt "$MIN" ]; then
    echo "Базата не тръгва: $IME липсва или е по-къса от $MIN знака." >&2
    exit 1
  fi
  case "$STOINOST" in
    *SMENI_ME*|*smeni-me*)
      echo "Базата не тръгва: $IME е примерната стойност от .env.example." >&2
      exit 1 ;;
  esac
done
exec docker-entrypoint.sh "$@"
