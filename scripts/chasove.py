"""Сумира реалните часове по етап от docs/sesii.csv (колони: дата,начало,край,етап,какво)."""
import csv
import sys
from collections import OrderedDict
from datetime import datetime

# Етапите се пишат на кирилица, точно както в дневника на оценките. Латинско „E1“ изглежда
# същото, но за компютъра е друг етап и часовете се разделят на две.
ETAPI = ("Е1", "Е2", "Е3", "Портфолио")


def minuti(nachalo: str, krai: str) -> int:
    """Минути между две времена ЧЧ:ММ в един ден. Край преди начало е грешка."""
    t0 = datetime.strptime(nachalo, "%H:%M")
    t1 = datetime.strptime(krai, "%H:%M")
    if t1 < t0:
        raise ValueError(f"краят {krai} е преди началото {nachalo}")
    return int((t1 - t0).total_seconds() // 60)


def v_minuti(chas: str) -> int:
    """„9:05“ и „09:05“ → 545: минути от началото на деня."""
    t = datetime.strptime(chas, "%H:%M")
    return t.hour * 60 + t.minute


def po_etapi(redove) -> "OrderedDict[str, float]":
    """Връща {етап: часове}, закръглени до 0.1, в реда на първо появяване."""
    return OrderedDict((e, round(m / 60, 1)) for e, m in minuti_po_etapi(redove).items())


def zapis(minuti_obshto: int) -> str:
    """Часовете в двата вида, за да не се четат грешно: 790 → „13,2 ч (13 ч 10 мин)“.
    Десетичният запис е в часове (0,2 ч = 12 мин), не в часове и минути."""
    return f"{minuti_obshto / 60:.1f}".replace(".", ",") + f" ч ({minuti_obshto // 60} ч {minuti_obshto % 60} мин)"


def minuti_po_etapi(redove) -> "OrderedDict[str, int]":
    """Връща {етап: минути} в реда на първо появяване; проверява редовете."""
    sbor = OrderedDict()
    vidyani = {}
    for nomer, red in enumerate(redove, start=2):  # ред 1 е заглавието
        etap = (red.get("етап") or "").strip()
        nachalo = (red.get("начало") or "").strip()
        krai = (red.get("край") or "").strip()
        if not (etap and nachalo and krai):
            # Не гадаем: непълен ред означава, че реалното време е неизвестно.
            raise ValueError(f"ред {nomer}: липсва етап, начало или край — допълни реда")
        if etap not in ETAPI:
            raise ValueError(f"ред {nomer}: непознат етап „{etap}“ — позволени са {', '.join(ETAPI)} (на кирилица)")
        try:
            sbor[etap] = sbor.get(etap, 0) + minuti(nachalo, krai)
        except ValueError as e:
            raise ValueError(f"ред {nomer}: {e}") from e
        data = (red.get("дата") or "").strip()
        # Сравнява се като време, не като текст: „9:30“ > „10:00“ като текст (Codex, находка 32).
        t0, t1 = v_minuti(nachalo), v_minuti(krai)
        for drug_nomer, (d, n, k) in vidyani.items():
            if d == data and t0 < v_minuti(k) and v_minuti(n) < t1:
                raise ValueError(
                    f"ред {nomer} ({data} {nachalo}–{krai}) се застъпва с ред {drug_nomer} ({n}–{k}) — "
                    "едно и също време не може да се брои два пъти"
                )
        vidyani[nomer] = (data, nachalo, krai)
    return sbor


def main(pat: str) -> None:
    with open(pat, encoding="utf-8", newline="") as f:
        try:
            rezultat = minuti_po_etapi(csv.DictReader(f))
        except ValueError as e:
            sys.exit(f"{pat}: {e}")
    for etap, minuti_obshto in rezultat.items():
        print(f"{etap}\t{zapis(minuti_obshto)}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "docs/sesii.csv")
