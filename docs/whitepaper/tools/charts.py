"""Draw the whitepaper's charts as plain SVG, light and dark from one file.

Run: python3 -I docs/whitepaper/tools/charts.py  (from the repository root).
Every number is computed here from a formula or copied from a named simulation output, so the
charts are made again in one command when a number changes. Colours: the first three slots of the
dataviz reference palette (blue, orange, aqua), validated all-pairs in both modes; text and axes
in ink tokens, never in a series colour. Each SVG switches its own colours under
prefers-color-scheme, so it reads on a light page, a dark page and in Obsidian.
"""
import math
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "figures"

STYLE = """
<style>
  .surface { fill: #fcfcfb; }
  .ink { fill: #0b0b0b; font: 13px system-ui, -apple-system, 'Segoe UI', sans-serif; }
  .muted { fill: #52514e; font: 12px system-ui, -apple-system, 'Segoe UI', sans-serif; }
  .grid { stroke: #e4e3df; stroke-width: 1; }
  .axis { stroke: #8a8984; stroke-width: 1; }
  .s1 { stroke: #2a78d6; } .s2 { stroke: #eb6834; } .s3 { stroke: #1baf7a; }
  .f1 { fill: #2a78d6; } .f2 { fill: #eb6834; } .f3 { fill: #1baf7a; }
  .line { fill: none; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
  .dash { stroke-dasharray: 5 4; }
  .dot { stroke: #fcfcfb; stroke-width: 2; }
  @media (prefers-color-scheme: dark) {
    .surface { fill: #1a1a19; }
    .ink { fill: #f0efec; } .muted { fill: #c3c2b7; }
    .grid { stroke: #34332f; } .axis { stroke: #77766f; }
    .s1 { stroke: #3987e5; } .s2 { stroke: #d95926; } .s3 { stroke: #199e70; }
    .f1 { fill: #3987e5; } .f2 { fill: #d95926; } .f3 { fill: #199e70; }
    .dot { stroke: #1a1a19; }
  }
</style>
"""

W, H = 720, 400
L, R, T, B = 64, 170, 28, 52  # margins; the right one holds direct labels


def esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


class Chart:
    def __init__(self, name, title, desc, xr, yr, xlabel, ylabel, xlog=False):
        self.name, self.title, self.desc = name, title, desc
        self.xr, self.yr, self.xlog = xr, yr, xlog
        self.xlabel, self.ylabel = xlabel, ylabel
        self.parts = []

    def x(self, v):
        a, b = self.xr
        if self.xlog:
            v, a, b = math.log10(v), math.log10(a), math.log10(b)
        return L + (v - a) / (b - a) * (W - L - R)

    def y(self, v):
        a, b = self.yr
        return H - B - (v - a) / (b - a) * (H - T - B)

    def frame(self, xticks, yticks, xfmt=str, yfmt=str):
        p = self.parts
        for t in yticks:
            p.append(f'<line class="grid" x1="{L}" x2="{W - R}" y1="{self.y(t):.1f}" y2="{self.y(t):.1f}"/>')
            p.append(f'<text class="muted" x="{L - 8}" y="{self.y(t) + 4:.1f}" text-anchor="end">{esc(yfmt(t))}</text>')
        for t in xticks:
            p.append(f'<text class="muted" x="{self.x(t):.1f}" y="{H - B + 18}" text-anchor="middle">{esc(xfmt(t))}</text>')
        p.append(f'<line class="axis" x1="{L}" x2="{W - R}" y1="{H - B}" y2="{H - B}"/>')
        p.append(f'<text class="muted" x="{(L + W - R) / 2:.1f}" y="{H - 12}" text-anchor="middle">{esc(self.xlabel)}</text>')
        p.append(f'<text class="muted" x="{L}" y="{T - 10}" text-anchor="start">{esc(self.ylabel)}</text>')

    def series(self, pts, cls, label, dash=False, dots=False, step=False, label_dy=0):
        if step:
            stepped = []
            for i, (a, b) in enumerate(pts):
                if i:
                    stepped.append((a, pts[i - 1][1]))
                stepped.append((a, b))
            pts = stepped
        d = " ".join(f"{self.x(a):.1f},{self.y(b):.1f}" for a, b in pts)
        self.parts.append(f'<polyline class="line {cls}{" dash" if dash else ""}" points="{d}"/>')
        if dots:
            for a, b in pts:
                self.parts.append(f'<circle class="dot {cls.replace("s", "f")}" cx="{self.x(a):.1f}" cy="{self.y(b):.1f}" r="4.5"/>')
        a, b = pts[-1]
        self.parts.append(f'<text class="ink" x="{self.x(a) + 10:.1f}" y="{self.y(b) + 4 + label_dy:.1f}">{esc(label)}</text>')

    def save(self):
        body = "\n".join(self.parts)
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" role="img" '
               f'aria-labelledby="t d">\n<title id="t">{esc(self.title)}</title>\n<desc id="d">{esc(self.desc)}</desc>\n'
               f'{STYLE}<rect class="surface" x="0" y="0" width="{W}" height="{H}" rx="8"/>\n{body}\n</svg>\n')
        (OUT / f"{self.name}.svg").write_text(svg)
        print("wrote", self.name)


# 1. A chain of L steps reaches its target only if every holder passes it on: q^L.
# q = 0.37 is the share that passed a letter on in Dodds, Muhamad, Watts (2003): about 63 %
# stopped at each step (see the sources section of the whitepaper).
c = Chart("fig-1-chains", "Сколько цепочек доходит до цели",
          "Доля цепочек длины L, которые доходят, если каждый держатель передаёт дальше с вероятностью q: q в степени L.",
          (1, 10), (0, 1), "шагов в цепочке, L", "доходит до цели")
c.frame(range(1, 11), [0, 0.25, 0.5, 0.75, 1], yfmt=lambda v: f"{round(v * 100)} %")
for q, cls, label, dy in [(0.95, "s1", "передают 95 %", 0), (0.75, "s2", "передают 75 %", -8),
                          (0.37, "s3", "37 %, опыт 2003 года", 8)]:
    c.series([(L_, q ** L_) for L_ in range(1, 11)], cls, label, dots=True, label_dy=dy)
c.save()

# 2. Reward a raiser needs for half of the reachable success, with free margins, by rarity and
# branching. Simulation 2 of the 20.11 game-theory round (sim2_output.txt), units: the most a
# giver needs = 1. b is the mean number of people each holder passes the link to.
sim2 = {1.5: [0.88, 1.20, 2.40, 5.70], 2.0: [0.50, 0.98, 1.73, 3.27], 3.0: [0.34, 0.64, 1.10, 2.13]}
rarity = [30, 100, 300, 1000]
c = Chart("fig-2-reward-rarity", "Какая награда нужна, чтобы найти редкого человека",
          "Симуляция: награда в ценах помощи, при которой поиск со свободными маржами находит помощника с половиной достижимой вероятности, по редкости помощника и ветвлению b.",
          (30, 1000), (0, 6), "редкость: один подходящий на n человек", "награда, в ценах помощи", xlog=True)
c.frame(rarity, [0, 1, 2, 3, 4, 5, 6], xfmt=lambda v: f"1 из {v}")
for b, cls in [(1.5, "s2"), (2.0, "s1"), (3.0, "s3")]:
    c.series(list(zip(rarity, sim2[b])), cls, f"ветвление {b:g}".replace(".", ","), dots=True)
c.save()

# 3. Competition of routes for one giver: N ~ Poisson(lambda) rival routes; mean margin a holder
# asks, M(1 - e^-lambda)/lambda, and what the giver pays, the least of the 1 + N margins.


def mean_paid(lam, steps=4000):
    lo = math.exp(-lam)
    total = lo
    h = (1 - lo) / steps
    for i in range(steps):
        m = lo + (i + 0.5) * h
        F = 1 - math.log(1 / m) / lam
        total += (1 - F) * math.exp(-lam * F) * h
    return total


lams = [0.25 * i for i in range(1, 41)]
c = Chart("fig-3-competition", "Несколько путей к одному помощнику сбивают маржу",
          "Равновесие: средняя маржа, которую назначает передающий, и маржа, которую помощник отдаёт в итоге, в долях от наибольшей возможной, по среднему числу других путей λ.",
          (0, 10), (0, 1), "сколько ещё путей в среднем, λ", "доля возможной маржи")
c.frame(range(0, 11, 2), [0, 0.25, 0.5, 0.75, 1], yfmt=lambda v: f"{round(v * 100)} %")
c.series([(0, 1)] + [(l, (1 - math.exp(-l)) / l) for l in lams], "s1", "назначают")
c.series([(0, 1)] + [(l, mean_paid(l)) for l in lams], "s2", "помощник отдаёт", label_dy=10)
c.save()

# 4. 👍 from donations: an address shows floor(sqrt(whole dollars counted)); credit is halved
# between raiser and giver. One pair against fresh pairs of $2 Hands (each address $1).
xs = list(range(0, 201, 2))
c = Chart("fig-4-ups", "👍 из взносов: корень у одного адреса, доллар у подставных",
          "Сколько 👍 даёт сумма взносов: одной паре raiser и помощник (по половине каждому, целая часть корня) и свежим парам по взносу 2 доллара. Подставные упираются в 1 👍 за доллар, не дешевле.",
          (0, 200), (0, 200), "взносов фондам, $", "👍 всего")
c.frame(range(0, 201, 50), [0, 50, 100, 150, 200])
c.series([(x, x) for x in xs], "s2", "свежие пары по $2", dash=True)
c.series([(x, 2 * math.isqrt(x // 2)) for x in xs], "s1", "одна пара", step=True)
c.save()

# --- The same four charts in English, for whitepaper.en.md (files end in -en) -----------------
c = Chart("fig-1-chains-en", "How many chains reach their target",
          "Share of chains of length L that arrive if each holder passes it on with probability q: q to the power L.",
          (1, 10), (0, 1), "steps in the chain, L", "reaches the target")
c.frame(range(1, 11), [0, 0.25, 0.5, 0.75, 1], yfmt=lambda v: f"{round(v * 100)}%")
for q, cls, label, dy in [(0.95, "s1", "95% pass it on", 0), (0.75, "s2", "75% pass it on", -8),
                          (0.37, "s3", "37%, the 2003 study", 8)]:
    c.series([(L_, q ** L_) for L_ in range(1, 11)], cls, label, dots=True, label_dy=dy)
c.save()

c = Chart("fig-2-reward-rarity-en", "What reward it takes to find a rare person",
          "Simulation: reward, in units of the price of help, at which a search with free margins finds a helper with half the reachable probability, by the helper's rarity and branching b.",
          (30, 1000), (0, 6), "rarity: one suitable person in n", "reward, in prices of help", xlog=True)
c.frame(rarity, [0, 1, 2, 3, 4, 5, 6], xfmt=lambda v: f"1 in {v}")
for b, cls in [(1.5, "s2"), (2.0, "s1"), (3.0, "s3")]:
    c.series(list(zip(rarity, sim2[b])), cls, f"branching {b:g}", dots=True)
c.save()

c = Chart("fig-3-competition-en", "Several routes to one helper drive the margin down",
          "Equilibrium: the mean margin a passer asks and the margin the helper pays in the end, as shares of the largest possible, by the mean number of other routes λ.",
          (0, 10), (0, 1), "other routes on average, λ", "share of the possible margin")
c.frame(range(0, 11, 2), [0, 0.25, 0.5, 0.75, 1], yfmt=lambda v: f"{round(v * 100)}%")
c.series([(0, 1)] + [(l, (1 - math.exp(-l)) / l) for l in lams], "s1", "asked")
c.series([(0, 1)] + [(l, mean_paid(l)) for l in lams], "s2", "the helper pays", label_dy=10)
c.save()

c = Chart("fig-4-ups-en", "👍 from donations: a root for one address, a dollar for fakes",
          "How many 👍 a sum of donations gives: to one pair, raiser and helper (half each, whole part of the root), and to fresh pairs of $2 donations. Fake addresses hit 1 👍 per dollar and go no cheaper.",
          (0, 200), (0, 200), "donated to listed causes, $", "👍 in all")
c.frame(range(0, 201, 50), [0, 50, 100, 150, 200])
c.series([(x, x) for x in xs], "s2", "fresh $2 pairs", dash=True)
c.series([(x, 2 * math.isqrt(x // 2)) for x in xs], "s1", "one pair", step=True)
c.save()
