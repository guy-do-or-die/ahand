"""Draw the whitepaper's three diagrams as plain SVG, light and dark from one file, in both languages.

Run: python3 -I docs/whitepaper/tools/diagrams.py  (from the repository root).
Same look as the charts (charts.py): ink tokens for text and lines, one series colour for the
money that moves, a hairline for each box. Each SVG switches its own colours under
prefers-color-scheme, so it reads on a light page, a dark page and in print.
"""
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "figures"

STYLE = """
<style>
  .surface { fill: #fcfcfb; }
  .box { fill: #f3f2ee; stroke: #c9c8c2; stroke-width: 1; }
  .box2 { fill: none; stroke: #c9c8c2; stroke-width: 1; stroke-dasharray: 4 4; }
  .ink { fill: #0b0b0b; font: 600 13px system-ui, -apple-system, 'Segoe UI', sans-serif; }
  .muted { fill: #52514e; font: 12px system-ui, -apple-system, 'Segoe UI', sans-serif; }
  .line { fill: none; stroke: #77766f; stroke-width: 1.5; }
  .money { fill: none; stroke: #2a78d6; stroke-width: 2.5; }
  .dash { stroke-dasharray: 5 4; }
  .head { fill: #77766f; } .headm { fill: #2a78d6; }
  @media (prefers-color-scheme: dark) {
    .surface { fill: #1a1a19; }
    .box { fill: #252523; stroke: #4a4944; } .box2 { stroke: #4a4944; }
    .ink { fill: #f0efec; } .muted { fill: #c3c2b7; }
    .line { stroke: #8f8e86; } .head { fill: #8f8e86; }
    .money { stroke: #3987e5; } .headm { fill: #3987e5; }
  }
</style>
<defs>
  <marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="head" d="M0 0 L10 5 L0 10 z"/></marker>
  <marker id="m" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path class="headm" d="M0 0 L10 5 L0 10 z"/></marker>
</defs>
"""


def esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


class D:
    def __init__(self, name, w, h, title, desc):
        self.name, self.w, self.h, self.title, self.desc = name, w, h, title, desc
        self.parts = []

    def box(self, x, y, w, h, lines, cls="box", sub=None):
        self.parts.append(f'<rect class="{cls}" x="{x}" y="{y}" width="{w}" height="{h}" rx="10"/>')
        n = len(lines) + (1 if sub else 0)
        top = y + h / 2 - (n - 1) * 9 + 4
        for i, line in enumerate(lines):
            self.parts.append(f'<text class="ink" x="{x + w / 2}" y="{top + i * 18:.1f}" text-anchor="middle">{esc(line)}</text>')
        if sub:
            self.parts.append(f'<text class="muted" x="{x + w / 2}" y="{top + len(lines) * 18:.1f}" text-anchor="middle">{esc(sub)}</text>')

    def text(self, x, y, s, cls="muted", anchor="middle"):
        self.parts.append(f'<text class="{cls}" x="{x}" y="{y}" text-anchor="{anchor}">{esc(s)}</text>')

    def path(self, d, money=False, dash=False):
        cls = ("money" if money else "line") + (" dash" if dash else "")
        self.parts.append(f'<path class="{cls}" d="{d}" marker-end="url(#{"m" if money else "a"})"/>')

    def save(self):
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {self.w} {self.h}" role="img" aria-labelledby="t d">\n'
               f'<title id="t">{esc(self.title)}</title>\n<desc id="d">{esc(self.desc)}</desc>\n{STYLE}'
               f'<rect class="surface" x="0" y="0" width="{self.w}" height="{self.h}" rx="8"/>\n' + "\n".join(self.parts) + "\n</svg>\n")
        (OUT / f"{self.name}.svg").write_text(svg)
        print("wrote", self.name)


WORDS = {
    "ru": dict(
        suffix="",
        d1=("Одна рука от просьбы до благодарности",
            "Просящий поднимает руку, ссылка идёт через двух передающих к ветеринару, ответ доходит только до просящего, одно спасибо в Core платит всем."),
        asker=("Просящий", "поднимает руку"), friend=("Подруга", "передаёт, 10 %"), zoo=("Знакомый", "передаёт, 5 %"),
        vet=("Ветеринар", "отвечает, 85 %"), link="ссылка", answer="ответ доходит только до просящего", thank="спасибо",
        core=("Core: 10 % + 5 % + 85 % = вся награда", "одна транзакция"),
        d2=("Signals над Core", "Приложения вызывают Core и Signals. Signals только читает Core. Взнос уходит фонду напрямую."),
        apps=("Приложения и читатели", "толкование, доверие от своих"), signals="Signals",
        receipts=("Квитанции 🙏 🙌", "факт участия, бесплатно"), ups=("👍 из взноса", "цена, по корню"), word=("Слово другому", "👍 или 👎, следующий шаг"),
        coreb=("Core", "неизменяемые факты"), cause=("Фонд из списка", ""), toS="квитанция, взнос, слово", toC="raise, thank, refund",
        reads="только читает: hands, thanks", money="деньги напрямую",
        d3=("Как документ меняется с экспериментом", "Модель и решение, первые руки, замер, сверка с моделью: если сходится, метка о подтверждении, если нет, новая версия документа."),
        model=("Модель и решение", "в этом документе"), first=("Первые руки", "на Base"), measure=("Замер", "b, q, маржи, обход"),
        match=("Сходится", "с моделью?"), yes="да", no="нет", confirmed=("Метка", "«подтверждено»"), newv=("Новая версия", "что изменилось и почему"),
    ),
    "en": dict(
        suffix="-en",
        d1=("One Hand from request to thanks",
            "The asker raises a Hand, the link goes through two passers to a vet, the answer reaches only the asker, and one thank in Core pays everyone."),
        asker=("Asker", "raises a Hand"), friend=("Friend", "passes it, 10%"), zoo=("Zoo contact", "passes it, 5%"),
        vet=("Vet", "answers, 85%"), link="link", answer="the answer reaches only the asker", thank="thank",
        core=("Core: 10% + 5% + 85% = the whole reward", "one transaction"),
        d2=("Signals over Core", "Apps call Core and Signals. Signals only reads Core. A donation goes straight to the cause."),
        apps=("Apps and readers", "interpretation, trust from one's own"), signals="Signals",
        receipts=("Receipts 🙏 🙌", "taking part, free"), ups=("👍 from a donation", "a price, by square root"), word=("A word to another", "👍 or 👎, the next step"),
        coreb=("Core", "immutable facts"), cause=("A listed cause", ""), toS="receipt, donation, word", toC="raise, thank, refund",
        reads="only reads: hands, thanks", money="money directly",
        d3=("How this document changes with the experiment", "Model and decision, first Hands, measurement, check against the model: if it matches, a confirmed label, if not, a new version of the document."),
        model=("Model and decision", "in this document"), first=("First Hands", "on Base"), measure=("Measure", "b, q, margins, bypass"),
        match=("Matches", "the model?"), yes="yes", no="no", confirmed=("Label", "“confirmed”"), newv=("New version", "what changed and why"),
    ),
}

for lang, w in WORDS.items():
    # 1. The chain
    d = D(f"diagram-1-chain{w['suffix']}", 720, 300, *w["d1"])
    xs = [20, 210, 400, 590]
    for x, key in zip(xs, ["asker", "friend", "zoo", "vet"]):
        d.box(x, 76, 130, 58, [w[key][0]], sub=w[key][1])
    for a, b in zip(xs, xs[1:]):
        d.path(f"M{a + 130} 105 L{b - 2} 105")
    d.text(180, 96, w["link"])
    d.path("M655 76 C 655 30, 85 30, 85 72", dash=True)
    d.text(360, 22, w["answer"])
    d.box(20, 216, 680, 58, [w["core"][0]], sub=w["core"][1])
    d.path("M85 134 L85 212", money=True)
    d.text(99, 178, w["thank"], anchor="start")
    for x in xs[1:]:
        d.path(f"M{x + 65} 216 L{x + 65} 138", money=True)
    d.save()

    # 2. Signals over Core
    X = 70
    d = D(f"diagram-2-signals{w['suffix']}", 760, 430, *w["d2"])
    d.box(X + 130, 16, 400, 58, [w["apps"][0]], sub=w["apps"][1])
    d.parts.append(f'<rect class="box2" x="{X + 82}" y="118" width="496" height="166" rx="12"/>')
    d.text(X + 98, 140, w["signals"], cls="ink", anchor="start")
    for i, key in enumerate(["receipts", "ups", "word"]):
        d.box(X + 98 + i * 158, 154, 150, 112, [w[key][0]], sub=w[key][1])
    d.box(X + 82, 350, 330, 58, [w["coreb"][0]], sub=w["coreb"][1])
    d.box(X + 470, 350, 150, 58, [w["cause"][0]])
    d.path(f"M{X + 330} 74 L{X + 330} 114")
    d.text(X + 342, 100, w["toS"], anchor="start")
    d.path(f"M{X + 130} 45 C {X - 40} 45, {X - 40} 379, {X + 78} 379")
    d.text(X + 125, 34, w["toC"], anchor="end")
    d.path(f"M{X + 247} 284 L{X + 247} 346")
    d.text(X + 259, 318, w["reads"], anchor="start")
    d.path(f"M{X + 331} 266 C {X + 340} 320, {X + 520} 300, {X + 540} 346", money=True)
    d.text(X + 600, 322, w["money"])
    d.save()

    # 3. The experiment loop
    d = D(f"diagram-3-experiment{w['suffix']}", 720, 260, *w["d3"])
    xs = [16, 192, 368, 544]
    for x, key in zip(xs, ["model", "first", "measure", "match"]):
        d.box(x, 40, 160, 64, [w[key][0]], sub=w[key][1])
    for a, b in zip(xs, xs[1:]):
        d.path(f"M{a + 160} 72 L{b - 4} 72")
    d.box(544, 170, 160, 64, [w["confirmed"][0]], sub=w["confirmed"][1])
    d.box(280, 170, 200, 64, [w["newv"][0]], sub=w["newv"][1])
    d.path("M624 104 L624 166")
    d.text(636, 140, w["yes"], anchor="start")
    d.path("M600 104 C 560 150, 520 200, 484 202")
    d.text(536, 160, w["no"])
    d.path("M280 202 C 120 202, 96 160, 96 108")
    d.save()
