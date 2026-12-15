import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
from chasove import minuti, po_etapi, zapis  # noqa: E402


class TestChasove(unittest.TestCase):
    def test_minuti(self):
        self.assertEqual(minuti("10:36", "11:16"), 40)

    def test_krai_predi_nachalo(self):
        with self.assertRaises(ValueError):
            minuti("12:00", "11:00")

    def test_po_etapi(self):
        redove = [
            {"етап": "Е1", "начало": "10:00", "край": "11:30"},
            {"етап": "Е2", "начало": "12:00", "край": "12:30"},
            {"етап": "Е1", "начало": "13:00", "край": "13:30"},
        ]
        self.assertEqual(dict(po_etapi(redove)), {"Е1": 2.0, "Е2": 0.5})

    def test_nepalen_red_kazva_koi(self):
        redove = [
            {"етап": "Е1", "начало": "10:00", "край": "11:00"},
            {"етап": ".", "начало": "12:50", "край": ""},
        ]
        with self.assertRaisesRegex(ValueError, "ред 3"):
            po_etapi(redove)

    def test_latinsko_e_e_greshka(self):
        with self.assertRaisesRegex(ValueError, "непознат етап"):
            po_etapi([{"етап": "E1", "начало": "10:00", "край": "11:00"}])

    def test_zastapvane(self):
        redove = [
            {"дата": "2026-11-26", "етап": "Е1", "начало": "12:06", "край": "16:30"},
            {"дата": "2026-11-26", "етап": "Е1", "начало": "12:50", "край": "14:20"},
        ]
        with self.assertRaisesRegex(ValueError, "застъпва"):
            po_etapi(redove)

    # Задача #10 от спринт 1 (Codex, находка 32): strptime приема „9:00“ без водеща нула, но
    # застъпването се сравняваше като низове — „9:30“ > „10:00“, защото „9“ > „1“.
    def test_zastapvane_bez_vodeshta_nula(self):
        redove = [
            {"дата": "2026-12-15", "етап": "Е3", "начало": "9:00", "край": "10:00"},
            {"дата": "2026-12-15", "етап": "Е3", "начало": "09:30", "край": "10:30"},
        ]
        with self.assertRaisesRegex(ValueError, "застъпва"):
            po_etapi(redove)

    def test_zastapvane_prez_desetiya_chas(self):
        redove = [
            {"дата": "2026-12-15", "етап": "Е3", "начало": "9:30", "край": "10:30"},
            {"дата": "2026-12-15", "етап": "Е3", "начало": "10:00", "край": "11:00"},
        ]
        with self.assertRaisesRegex(ValueError, "застъпва"):
            po_etapi(redove)

    def test_bez_vodeshta_nula_bez_zastapvane(self):
        redove = [
            {"дата": "2026-12-15", "етап": "Е3", "начало": "9:00", "край": "9:30"},
            {"дата": "2026-12-15", "етап": "Е3", "начало": "10:00", "край": "11:00"},
        ]
        self.assertEqual(dict(po_etapi(redove)), {"Е3": 1.5})

    def test_razlichni_dni_ne_se_zastapvat(self):
        redove = [
            {"дата": "2026-11-26", "етап": "Е1", "начало": "12:06", "край": "16:30"},
            {"дата": "2026-11-27", "етап": "Е1", "начало": "12:50", "край": "14:20"},
        ]
        self.assertEqual(dict(po_etapi(redove)), {"Е1": 5.9})


class TestZapis(unittest.TestCase):
    def test_desetichni_chasove_i_minuti(self):
        # 0,2 ч са 12 минути, не 20: записът показва и двата вида, за да не се бъркат.
        self.assertEqual(zapis(790), "13,2 ч (13 ч 10 мин)")
        self.assertEqual(zapis(90), "1,5 ч (1 ч 30 мин)")
        self.assertEqual(zapis(48), "0,8 ч (0 ч 48 мин)")


if __name__ == "__main__":
    unittest.main()
