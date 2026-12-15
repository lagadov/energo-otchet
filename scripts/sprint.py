"""Резултатът на спринт 1 от датите, които GitHub записва за всяка задача.

Вход: JSON със задачите от https://api.github.com/repos/lagadov/energo-otchet/issues?state=all,
всяка с историята си (/issues/<n>/events) в поле "_events" — docs/e3/zapisi/.
Пуска се: python3 scripts/sprint.py <файл.json>
Време за преминаване = затворена − създадена. Време в работа = затворена − последното
поставяне на етикета „в-работа“ преди затварянето. Issue #1 е създаден по грешка и не се брои.
"""
import json
import os
import statistics
import sys
from datetime import datetime

IZVAN_SPRINTA = {1: "създаден по грешка при създаването на етикета, затворен след 10 s"}


def vreme(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def mediana(xs):
    return f"{statistics.median(xs):.0f}" if xs else "—"


def main(pat):
    zadachi = [x for x in json.load(open(pat, encoding="utf-8")) if x["number"] not in IZVAN_SPRINTA]
    redove, intervali = [], []
    for z in zadachi:
        vid = "код" if any(l["name"] == "код" for l in z["labels"]) else "документ"
        sazd = vreme(z["created_at"])
        zatv = vreme(z["closed_at"]) if z["closed_at"] else None
        v_rabota = [vreme(e["created_at"]) for e in z["_events"]
                    if e["event"] == "labeled" and e["label"]["name"] == "в-работа" and (not zatv or vreme(e["created_at"]) <= zatv)]
        nachalo = v_rabota[-1] if v_rabota else None
        prem = (zatv - sazd).total_seconds() / 60 if zatv else None
        rab = (zatv - nachalo).total_seconds() / 60 if zatv and nachalo else None
        if nachalo and zatv:
            intervali.append((nachalo, zatv, z["number"]))
        redove.append((z["number"], vid, sazd, nachalo, zatv, prem, rab, z["title"]))

    print("| № | Вид | Създадена (UTC) | В работа от | Затворена | Преминаване, мин | В работа, мин | Задача |")
    print("|---|---|---|---|---|---|---|---|")
    for n, vid, sazd, nach, zatv, prem, rab, ime in redove:
        f = lambda t: f"{t:%m-%d %H:%M}" if t else "—"
        print(f"| #{n} | {vid} | {f(sazd)} | {f(nach)} | {f(zatv) if zatv else 'отворена'} | "
              f"{prem:.0f} | {rab:.0f} | {ime} |" if prem is not None and rab is not None else
              f"| #{n} | {vid} | {f(sazd)} | {f(nach)} | {f(zatv) if zatv else 'отворена'} | — | — | {ime} |")
    print()
    for vid in ("код", "документ"):
        zatv = [r for r in redove if r[1] == vid and r[4]]
        print(f"{vid}: затворени {len(zatv)} от {sum(r[1] == vid for r in redove)}; "
              f"медиана на преминаването {mediana([r[5] for r in zatv])} мин, "
              f"на времето в работа {mediana([r[6] for r in zatv if r[6] is not None])} мин")
    zatvoreni = [r for r in redove if r[4]]
    dni = sorted({r[4].date() for r in zatvoreni})
    for d in dni:
        print(f"пропускателна способност {d}: {sum(r[4].date() == d for r in zatvoreni)} затворени")
    intervali.sort()
    zastapvane = [(a[2], b[2]) for a, b in zip(intervali, intervali[1:]) if b[0] < a[1]]
    print("ограничение „една задача в работа“:", "спазено" if not zastapvane else f"нарушено при {zastapvane}")


if __name__ == "__main__":
    # Без аргумент — последният запазен запис. Скриптът не тегли нищо от GitHub: чете файла.
    main(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "docs/e3/zapisi/github-issues-2026-12-15.json"))
