"""Regenerate the paired edge plot from the fresh panel with Python 3."""
from statistics import median
from river14report import rows

header, *data = rows("fixed")
assert header["seed"] == 401581249 and header["names"][-1] == "numpy"
groups = [t["name"] for t in header["templates"]]
output = []
add = output.append
ink, grey, old, new = "#e9f0ff", "#b3c2db", "#ffaf75", "#53e5c0"


def label(x, y, s, color=ink, size=14, bold=400, anchor="start"):
    add(f'<text x="{x}" y="{y}" font-size="{size}" fill="{color}" '
        f'font-weight="{bold}" text-anchor="{anchor}">{s}</text>')


def point(v):
    return round(456 + 49 * v, 2)


def edge(r, i):
    return 100 * r["scores"][i]["edges"][-1]


add('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 990 840" role="img" '
    'aria-labelledby="title desc" font-family="system-ui, sans-serif">')
add('<title id="title">Riffle against GTO Lab at 500 iterations</title>')
add('<desc id="desc">Each row is a fresh board. All 24 green circles are above zero. '
    'Three orange squares are above zero. Values are basis points of the pot.</desc>')
add('<rect width="990" height="840" rx="16" fill="#101c31"/>')
label(26, 43, "River edge against GTO Lab", size=27, bold=700)
label(26, 71, "24 fresh boards   /   500 iterations per solver   /   both seats", grey, 16)
label(259, 108, "Expected gain in basis points of the pot", grey, 14)
label(848, 108, "■  1.3", old, 16, 700, "end")
label(953, 108, "●  1.4", new, 16, 700, "end")
for tick in range(-4, 8):
    x = point(tick)
    color = "#8499bb" if tick == 0 else "#293a54"
    add(f'<path d="M{x} 146 V768" stroke="{color}"/>')
    label(x, 136, f"{tick:+}" if tick else "0", grey, 13, 500, "middle")
for gi, name in enumerate(groups):
    subset = sorted((r for r in data if r["name"] == name), key=lambda r: edge(r, 1))
    for i, r in enumerate(subset):
        y = 163 + gi * 210 + i * 25
        if not i:
            label(24, y + 5, name, grey, 14, 700)
        label(125, y + 5, r["board"], ink, 14)
        a, b = (edge(r, j) for j in (0, 1))
        x, z = point(a), point(b)
        add(f'<path d="M{x} {y} H{z}" stroke="#8b9dbb" stroke-width="2"/>')
        add(f'<rect x="{x-4:.2f}" y="{y-4}" width="8" height="8" fill="{old}"/>')
        add(f'<circle cx="{z}" cy="{y}" r="4.5" fill="{new}"/>')
        label(848, y + 5, f"{a:+.2f}", old, 14, 500, "end")
        label(953, y + 5, f"{b:+.2f}", new, 14, 500, "end")
    add(f'<path d="M24 {y+17} H959" stroke="#30405a"/>')
label(25, 811, "Median across boards", ink, 16, 600)
for i, (x, color) in enumerate([(848, old), (953, new)]):
    label(x, 811, f"{median(edge(r,i) for r in data):+.2f}", color, 16, 700, "end")
add("</svg>")
print("\n".join(output))
