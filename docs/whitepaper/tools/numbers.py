"""Recompute every number the whitepaper states from a formula.

Run: python3 -I docs/whitepaper/tools/numbers.py  (from the repository root). Prints one line per
check, "ok" or "MISMATCH". Nothing here reads the network: prices are the ones the 29.11 rounds
used, written down below.
"""
import math
import random

random.seed(29)
fails = 0


def check(name, got, want, tol=0.0):
    global fails
    ok = abs(got - want) <= tol
    if not ok:
        fails += 1
    print(f"{'ok      ' if ok else 'MISMATCH'} {name}: got {got!r}, want {want!r}")


# Prices of 29.11.2026, as the rounds of that day used them.
ETH_USD = 1670
BASE_GWEI = 0.006
ETH_GWEI_TODAY = 0.0419
ETH_GWEI_BUSY = 30


def usd(gas, gwei):
    return gas * gwei * 1e-9 * ETH_USD


check("100k gas on Base, $", round(usd(100_000, BASE_GWEI), 4), 0.0010)
check("100k gas on Ethereum today, $", round(usd(100_000, ETH_GWEI_TODAY), 4), 0.0070)
check("100k gas on Ethereum at 30 gwei, $", round(usd(100_000, ETH_GWEI_BUSY), 2), 5.01)
# A Hand raised and thanked to one's own second wallet (round of 29.11, `culture`): 343 000 gas.
check("self-thank circle on Base, $", round(usd(343_000, BASE_GWEI), 4), 0.0034)

# --- Core: the split of one thank -------------------------------------------------------------
# margin_i = floor(R * (c_i - c_{i+1}) / 10000); the giver gets the rest. how-it-works.md, step 5.
R = 40_000_000  # 40 test dollars, 6 decimals
claims = [10_000, 9_000, 8_500]
margins = [R * (claims[i] - claims[i + 1]) // 10_000 for i in range(len(claims) - 1)]
check("first shaker of 40 at 10 %", margins[0] / 1e6, 4.0)
check("second shaker at 5 %", margins[1] / 1e6, 2.0)
check("giver keeps the rest", (R - sum(margins)) / 1e6, 34.0)

# --- Repeated game: honest thanks hold if delta >= R / V --------------------------------------
check("delta for R=100, V=500", 100 / 500, 0.2)
check("delta for R=450, V=500", 450 / 500, 0.9)

# --- Bypass ceiling: margins M <= K / R -------------------------------------------------------
for reward, want in [(20, 0.25), (100, 0.05), (1000, 0.005)]:
    check(f"bypass ceiling K=$5, R=${reward}", 5 / reward, want)

# --- Competition of routes: N ~ Poisson(lambda) rivals, mixed equilibrium ----------------------
# F(m) = 1 - ln(M/m)/lambda on [M e^-lambda, M]. Mean margin asked: M (1 - e^-lambda) / lambda.
# What the giver pays is the least margin of the 1 + N routes; integrate P(min > m).


def mean_asked(lam):
    return (1 - math.exp(-lam)) / lam


def mean_paid(lam, steps=200_000):
    lo = math.exp(-lam)
    total = lo  # below the support the least margin is surely above m
    h = (1 - lo) / steps
    for i in range(steps):
        m = lo + (i + 0.5) * h
        F = 1 - math.log(1 / m) / lam
        total += (1 - F) * math.exp(-lam * F) * h
    return total


for lam, asked, paid in [(1, 0.63, 0.55), (3, 0.32, 0.12), (10, 0.10, 0.0)]:
    check(f"mean margin asked, lambda={lam}", round(mean_asked(lam), 2), asked)
    check(f"mean margin paid, lambda={lam}", round(mean_paid(lam), 2), paid, tol=0.011)
for lam, paid in [(0.5, 0.76), (2, 0.27), (5, 0.024)]:
    check(f"mean margin paid, lambda={lam}", round(mean_paid(lam), 3), paid, tol=0.011)

# --- 👍: floor of the square root of whole dollars counted ------------------------------------


def ups(dollars):
    return math.isqrt(int(dollars))


# the k-th 👍 costs (2k - 1) counted dollars, twice that in donations when the credit is halved
for k in [1, 2, 5, 10]:
    check(f"credit for the {k}-th 👍", k * k - (k - 1) ** 2, 2 * k - 1)
# Level L at a donation share s of the reward, credit halved: thanks worth 2 L^2 / s.
for share, L, want in [(0.01, 1, 200), (0.01, 5, 5000), (0.01, 25, 125_000), (0.01, 100, 2_000_000),
                       (0.05, 5, 1000), (0.10, 5, 500)]:
    check(f"reward thanked for {L} 👍 at {share:.0%}", round(2 * L * L / share), want)

# Sybil bound: sum floor(sqrt(x_i)) <= sum x_i over integers x_i >= 0
worst = 0
for _ in range(20_000):
    xs = [random.randint(0, 50) for _ in range(random.randint(1, 30))]
    worst = max(worst, sum(ups(x) for x in xs) - sum(xs))
check("Σ⌊√x⌋ − Σx never positive (20 000 draws)", worst <= 0, True)
check("$100 on one pair", 2 * ups(50), 14)
check("$100 in $2 Hands, fresh pairs", 50 * 2 * ups(1), 100)
check("$1 000 on one pair", 2 * ups(500), 44)
check("$10 000 on one pair", 2 * ups(5000), 140)

# Option B: shown = (⌊√counted⌋ − spent) + ⌊√received⌋. Two roots on one address: K shown for ⌈K²/2⌉.
K = 10
best = min(a + b for a in range(0, 101) for b in range(0, 101) if ups(a) + ups(b) >= K)
check("option B: least dollars for 10 shown 👍", best, math.ceil(K * K / 2))

# A word that costs c own 👍: ⌊⌊√x⌋ / c⌋ = ⌊√(x / c²)⌋, so a farm pays c² more
for c in [2, 3]:
    bad = [x for x in range(0, 20_000) if ups(x) // c != math.isqrt(x // (c * c))]
    check(f"⌊⌊√x⌋/{c}⌋ = ⌊√(x/{c}²)⌋ for x < 20 000", len(bad), 0)

# --- Search through people: a chain survives L steps with probability q^L ----------------------
# Dodds, Muhamad, Watts 2003: per-step attrition is stated in check/sources; here only the formula.
for q, L in [(0.37, 6), (0.75, 6), (0.95, 6)]:
    print(f"info     chain of {L} steps survives at q={q}: {q ** L:.4f}")

print("fails:", fails)

# --- Cost table for the whitepaper's appendix: gas measured by the rounds named in each row ------
COSTS = [
    ("raise, не первая рука (Core, замер 20.11)", 170_396),
    ("thank, прямой путь (Core, замер 20.11)", 127_204),
    ("thank, три передачи (Core, замер 20.11)", 264_277),
    ("каждая лишняя передача в thank", 45_600),
    ("refund (Core, замер 20.11)", 60_085),
    ("рука на $1 и thank своему кошельку (замер 29.11)", 343_000),
    ("mintThank: 🙏 и 🙌 по доказательству (замер 29.11)", 117_000),
    ("donate в USDC, первый взнос с 🙏🙌 (замер 29.11)", 286_482),
    ("donate, следующий взнос того же адреса", 167_906),
    ("donateV3, обмен через один пул (замер 29.11)", 422_986),
    ("donateV4, обмен через один пул (замер 29.11)", 369_809),
    ("слово 👍 другому, модель варианта Б, первое", 76_947),
    ("👎 с нулём, модель (замер 29.11)", 23_954),
]
print("\n| Действие | Газ | Base | Ethereum сегодня | Ethereum при 30 gwei |\n|---|---|---|---|---|")
for name, gas in COSTS:
    ru = lambda v, n: f"${v:.{n}f}".replace(".", ",")
    print(f"| {name} | " + f"{gas:,}".replace(",", " ") + f" | {ru(usd(gas, BASE_GWEI), 4)} | {ru(usd(gas, ETH_GWEI_TODAY), 4)} | {ru(usd(gas, ETH_GWEI_BUSY), 2)} |")
print("fails:", fails)
