"""Радарна диаграма на самооценката (учебник, 6.8-9, стъпка 3) — SVG без външни библиотеки.
Пуска се: python3 scripts/radar.py  →  docs/portfolio/radar.svg
Нивата: 1 Начинаещ, 2 Практикуващ, 3 Опитен, 4 Водещ. Целевата линия се попълва от плана."""
import math, os
STALBOVE = ["1 Стек", "2 Архитектури", "3 Процеси", "4 Квантови", "5 Отговорност"]
ZAYAVENO = [2, 2, 2, 1, 2]
POTVARDENO = [1, 2, 2, 1, 2]
CEL = [2, 3, 3, 2, 3]  # от docs/portfolio/plan.md
W, H, CX, CY, R = 640, 500, 320, 250, 170
def tochka(i, v):
    a = -math.pi / 2 + 2 * math.pi * i / 5
    return CX + R * v / 4 * math.cos(a), CY + R * v / 4 * math.sin(a)
def poly(vals, cvyat, tire=""):
    p = " ".join(f"{x:.1f},{y:.1f}" for x, y in (tochka(i, v) for i, v in enumerate(vals)))
    return f'<polygon points="{p}" fill="{cvyat}" fill-opacity="0.15" stroke="{cvyat}" stroke-width="2.5" {tire}/>'
o = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" font-family="Arial" font-size="13">',
     '<rect width="100%" height="100%" fill="white"/>']
for n in range(1, 5):
    o.append(poly([n]*5, "#bbb").replace('fill-opacity="0.15"', 'fill-opacity="0"').replace('stroke-width="2.5"', 'stroke-width="1"'))
    x, y = tochka(0, n); o.append(f'<text x="{x+4:.0f}" y="{y+4:.0f}" fill="#888" font-size="11">{n}</text>')
for i, s in enumerate(STALBOVE):
    x, y = tochka(i, 4); o.append(f'<line x1="{CX}" y1="{CY}" x2="{x:.1f}" y2="{y:.1f}" stroke="#ccc"/>')
    lx, ly = tochka(i, 4.6); o.append(f'<text x="{lx:.0f}" y="{ly:.0f}" text-anchor="middle">{s}</text>')
o.append(poly(ZAYAVENO, "#d97706", 'stroke-dasharray="6 4"'))
o.append(poly(POTVARDENO, "#2563eb"))
if CEL: o.append(poly(CEL, "#16a34a", 'stroke-dasharray="2 3"'))
leg = [("#d97706", "заявено"), ("#2563eb", "потвърдено с артефакт")] + ([("#16a34a", "целева роля")] if CEL else [])
for k, (c, t) in enumerate(leg):
    o.append(f'<rect x="{120+k*190}" y="{H-30}" width="14" height="14" fill="{c}"/><text x="{140+k*190}" y="{H-18}">{t}</text>')
o.append("</svg>")
p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "docs", "portfolio", "radar.svg")
open(p, "w", encoding="utf-8").write("\n".join(o)); print(p)
