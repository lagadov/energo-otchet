"""Четирите показателя за доставка (DORA) от записа на run-овете в GitHub Actions.

Вход: JSON от https://api.github.com/repos/lagadov/energo-otchet/actions/runs?per_page=100,
запазен в docs/e3/zapisi/. Пуска се: python3 scripts/pokazateli.py <файл.json>
Нищо не се въвежда на ръка освен списъка на НАРОЧНО червените commit-и (тест преди код).
"""
import json
import os
import statistics
import sys
from datetime import datetime

# Commit-и, които трябваше да са червени: тестовете са подадени преди кода (вж. docs/e3).
NAROCHNO_CHERVENI = {
    "cf56407": "тестове за ключа на електромера преди ADR-0004",
    "1f195df": "задача #9 — тестове преди кода",
    "cc3ea1f": "задача #10 — тестове преди кода",
}


def vreme(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def main(pat: str) -> None:
    d = json.load(open(pat, encoding="utf-8"))
    runs = sorted((x for x in d["workflow_runs"] if x["status"] == "completed"), key=lambda x: x["created_at"])
    uspeshni = [x for x in runs if x["conclusion"] == "success"]
    padnali = [x for x in runs if x["conclusion"] == "failure"]
    neplanirani = [x for x in padnali if x["head_sha"][:7] not in NAROCHNO_CHERVENI]
    nachalo, krai = vreme(runs[0]["created_at"]), vreme(runs[-1]["updated_at"])
    dni = (krai - nachalo).total_seconds() / 86400
    aktivni = sorted({vreme(x["created_at"]).date() for x in runs})

    print(f"Период: {nachalo:%Y-%m-%d %H:%M} – {krai:%Y-%m-%d %H:%M} UTC ({dni:.1f} дни, {len(aktivni)} дни с работа)")
    print(f"Run-ове: {len(runs)} — успешни {len(uspeshni)}, паднали {len(padnali)} "
          f"(от тях нарочно червени: {len(padnali) - len(neplanirani)})")
    print()
    print("1. Честота на доставка (успешно сглобен и проверен образ на main):")
    print(f"   {len(uspeshni)} за {dni:.1f} дни = {len(uspeshni) / dni:.1f} на ден; "
          f"{len(uspeshni) / len(aktivni):.1f} на ден с работа")
    vodeshto = [(vreme(x["updated_at"]) - vreme(x["head_commit"]["timestamp"])).total_seconds() / 60 for x in uspeshni]
    print("2. Време от commit до проверен образ:")
    print(f"   медиана {statistics.median(vodeshto):.1f} мин (най-малко {min(vodeshto):.1f}, най-много {max(vodeshto):.1f})")
    print("3. Дял на неуспешните промени:")
    print(f"   {len(neplanirani)} от {len(runs) - (len(padnali) - len(neplanirani))} = "
          f"{len(neplanirani) / (len(runs) - (len(padnali) - len(neplanirani))) * 100:.1f} % (без нарочно червените); "
          f"с тях {len(padnali)} от {len(runs)} = {len(padnali) / len(runs) * 100:.1f} %")
    print("4. Време за възстановяване (паднал run → следващ успешен):")
    vazst = []
    for f in neplanirani:
        sledvasht = next((x for x in uspeshni if x["created_at"] > f["created_at"]), None)
        if sledvasht:
            minuti = (vreme(sledvasht["updated_at"]) - vreme(f["updated_at"])).total_seconds() / 60
            vazst.append(minuti)
            print(f"   {f['head_sha'][:7]} → {sledvasht['head_sha'][:7]}: {minuti:.1f} мин")
    print(f"   медиана {statistics.median(vazst):.1f} мин")


if __name__ == "__main__":
    # Без аргумент — последният запазен запис. Скриптът не тегли нищо от GitHub: чете файла.
    main(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "docs/e3/zapisi/github-runs-2026-12-15.json"))
