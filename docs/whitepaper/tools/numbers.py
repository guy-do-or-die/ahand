"""Recompute the whitepaper's numbers that follow from a formula or a price.

Run: python3 -I docs/whitepaper/tools/numbers.py  (from the repository root). Prints one line per
check, "ok" or "MISMATCH". Nothing here reads the network: prices are the ones of 3.12, written
down below. Numbers tagged [simulation] come from the models in tools/sims, each
saved with its output; [measured] gas is copied from the measurement rounds or Core's gas snapshot
(contracts/snapshots/GasTest.json, SignalsGasTest.json, SignalsSwapTest.json) named in each row.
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


# Prices of 3.12.2026: ETH from Coinbase's spot price (Circle's paymaster on Base read $1,566.57 the
# same hour), Base eth_gasPrice on mainnet.base.org, Ethereum the median base fee of the day's blocks
# (one in a hundred of the last 7 200; the spot read 4.9 gwei in an afternoon spike), 30 gwei for a busy day.
ETH_USD = 1563
BASE_GWEI = 0.006
ETH_GWEI_TODAY = 0.2
ETH_GWEI_BUSY = 30


def usd(gas, gwei):
    return gas * gwei * 1e-9 * ETH_USD


check("100k gas on Base, $", round(usd(100_000, BASE_GWEI), 4), 0.0009)
check("100k gas on Ethereum today, $", round(usd(100_000, ETH_GWEI_TODAY), 4), 0.0313)
check("100k gas on Ethereum at 30 gwei, $", round(usd(100_000, ETH_GWEI_BUSY), 2), 4.69)
# A Hand raised and thanked to one's own second wallet: a Hand without a reward (
# raise 125 651 + thank 112 117, measured on Core keeping who gave, with Gas.t.sol's helpers on 3.12) up to a
# rewarded Hand and a fresh wallet (GasTest.json, raise_nextHand 170 418 + thank_direct 150 036).
for gas, base, eth, busy in [(125_651 + 112_117, 0.0022, 0.0743, 11.15), (170_418 + 150_036, 0.0030, 0.1002, 15.03)]:
    check(f"self-thank circle {gas} gas on Base, $", round(usd(gas, BASE_GWEI), 4), base)
    check(f"self-thank circle {gas} gas on Ethereum today, $", round(usd(gas, ETH_GWEI_TODAY), 4), eth)
    check(f"self-thank circle {gas} gas at 30 gwei, $", round(usd(gas, ETH_GWEI_BUSY), 2), busy)
# The thank alone to a fresh second wallet, the Hand already raised: thank_direct, 150 036 gas.
# (thank_firstThank, 167 136, is the first thank in Core's life and happens once.)
check("thank to one's own wallet on Base, $", round(usd(150_036, BASE_GWEI), 4), 0.0014)
check("thank to one's own wallet on Ethereum today, $", round(usd(150_036, ETH_GWEI_TODAY), 4), 0.0469)
check("thank to one's own wallet at 30 gwei, $", round(usd(150_036, ETH_GWEI_BUSY), 2), 7.04)
# The circle in sections 4.6 and 0: 238 to 320 thousand gas, $11-15 at 30 gwei, $0.074-0.100 today.
check("circle at 30 gwei from, whole dollars", round(usd(237_768, ETH_GWEI_BUSY)), 11)
check("circle at 30 gwei to, whole dollars", round(usd(320_454, ETH_GWEI_BUSY)), 15)
# Attacks of the 29.11 rounds, their gas repriced at 3.12 (gas from knowledge/plan/research/2026-11-29-*):
# a 👍 by a farm, word-price D: $1 + 362 841 gas; a ring of 8 wallets
# for 12 months: $12 to donees and 6 622 854 gas per wallet ($343.81 at 30 gwei and $1,670); a friend
# named on a route with a share of zero: the thank, 159 281 gas ($7.98 at 30 gwei and $1,670); a sold
# vote in one EIP-7702 transaction: 155 380 gas.
check("a farm's 👍 on Base, $", round(1 + usd(362_841, BASE_GWEI), 4), 1.0034)
check("a ring wallet's year on Base, $", round(12 + usd(6_622_854, BASE_GWEI), 2), 12.06)
check("a friend on a route on Base, $", round(usd(159_281, BASE_GWEI), 4), 0.0015)
check("a sold vote on Base, $", round(usd(155_380, BASE_GWEI), 4), 0.0015)
# Signals' mints (SignalsGasTest.json on exp/line-contracts): both, the 🙌 alone, the author's 🙏 with the 🙌.
check("mintThank on Base, $", round(usd(120_529, BASE_GWEI), 4), 0.0011)
check("mintGive on Base, $", round(usd(95_347, BASE_GWEI), 4), 0.0009)
for gas in [125_039, 133_225]:
    check(f"mintThankByAuthor {gas} gas on Base, $", round(usd(gas, BASE_GWEI), 4), 0.0012)
# The ✋ and the 🤝 of 20.12 (SignalsGasTest.json, mintRaise_first and mintShake_first): the 🤝 taken by
# its account itself along a route of three Shakes. Priced as every other row, at 3.12.
check("mintRaise on Base, $", round(usd(84_470, BASE_GWEI), 4), 0.0008)
check("mintShake on Base, $", round(usd(104_761, BASE_GWEI), 4), 0.0010)
# 👎 (WordGasTest.json): on the giver and on the raiser, paid to a donee, then out of counted.
for gas, base in [(176_888, 0.0017), (204_713, 0.0019), (141_640, 0.0013), (169_464, 0.0016)]:
    check(f"👎 {gas} gas on Base, $", round(usd(gas, BASE_GWEI), 4), base)
# Whole 👎 on a giver: 1 % of a reward of $100 is one whole dollar paid for 👎.
check("reward for one whole 👎 on a giver, $", 1 / 0.01, 100)
# Tip (TipGasTest.json on exp/tip 22a9ac72): a direct route, one Shake, three Shakes.
for gas, base in [(107_750, 0.0010), (153_954, 0.0014), (245_668, 0.0023)]:
    check(f"tip {gas} gas on Base, $", round(usd(gas, BASE_GWEI), 4), base)
# Gas paid in USDC (knowledge/plan/research/2026-11-29-usdc-gas, the SDK's OP_OVERHEAD_GAS and
# DELEGATION_GAS): 400 916 gas used by the operation against 220 537 for the same calls as two
# transactions, 462 567 with the delegation.
check("gas in USDC, added to an action", 400_916 - 220_537, 180_379)
check("gas in USDC, the delegation", 462_567 - 400_916, 61_651)
check("gas in USDC on Base, $", round(usd(180_400, BASE_GWEI), 4), 0.0017)

# --- Whether to pass: a* = (1 - F) / (1 - F + pi F) ---------------------------------------------


def a_star(F, pi):
    return (1 - F) / (1 - F + pi * F)


for F, pi, want in [(0.8, 1, 0.2), (0.95, 1, 0.05), (0.8, 0.5, 0.33), (0.95, 0.5, 0.095)]:
    check(f"a* at F={F}, pi={pi}", round(a_star(F, pi), 3 if want < 0.1 else 2), want)
# passing minus keeping = alpha[(1-a)(1-x) - a pi x], zero at a = a* when x = F
for F, pi in [(0.8, 1), (0.8, 0.5), (0.95, 0.5)]:
    a = a_star(F, pi)
    check(f"passing equals keeping at a*, F={F}, pi={pi}", round((1 - a) * (1 - F) - a * pi * F, 12), 0.0)

# --- Granovetter 1973: the popular 84% --------------------------------------------------------
check("weak ties: occasionally + rarely, %", round(55.6 + 27.8, 1), 83.4)

# --- Figure 4 (tools/sims/sim2_output.txt): growth of the reward from 1 in 30 to 1 in 1,000 ------
for b, lo, hi in [(1.5, 0.88, 5.70), (2.0, 0.50, 3.27), (3.0, 0.34, 2.13)]:
    check(f"reward growth 1/30 to 1/1000 at b={b} about 6.5x", abs(hi / lo - 6.5) < 0.3, True)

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

# --- aHand's Builder Code (ERC-8021): "bc_d0zjyt8j", its length, schema 0, the 16-byte marker ---------
suffix = list(b"bc_d0zjyt8j") + [11, 0] + [0x80, 0x21] * 8
check("Builder Code suffix, bytes", len(suffix), 29)
check("Builder Code suffix, gas", sum(4 if b == 0 else 16 for b in suffix), 452)
# Core keeping who gave: thank_direct 127 204 -> 150 036 in contracts/snapshots/GasTest.json
check("Core keeping who gave, gas on a thank", 150_036 - 127_204, 22_832)
check("Core keeping who gave on Base, $", round(usd(22_832, BASE_GWEI), 4), 0.0002)
# Signals reads the slot Core added: donate_first 287 314 -> 289 859 in SignalsGasTest.json, about as much on a mint
check("Signals reading who gave, gas on a donation", 289_859 - 287_314, 2_545)

# --- Cost table for the whitepaper's appendix: Core's and Signals' gas snapshots (contracts/snapshots)
# of 3.12 and Tip's, and the 29.11 rounds where a row says so ------
COSTS = [
    ("raise, не первая рука (снимок газа Core)", 170_418),
    ("fund, добавить к награде", 58_845),
    ("extend, отодвинуть срок", 31_765),
    ("thank, прямой путь (снимок газа Core)", 150_036),
    ("thank, три Shake'а", 287_109),
    ("каждый лишний Shake в thank", 45_600),
    ("refund", 60_174),
    ("withdraw, выплата, оставшаяся ждать", 67_854),
    ("рука без награды и thank своему второму кошельку (замер на Core, 3.12)", 125_651 + 112_117),
    ("рука с наградой и thank свежему второму кошельку (снимок газа Core)", 170_418 + 150_036),
    ("thank свежему второму кошельку, рука уже поднята (снимок газа Core)", 150_036),
    ("mintThank: 🙏 и 🙌 по доказательству, первые Signals обоих аккаунтов (снимок газа Signals)", 120_529),
    ("mintGive: один 🙌", 95_347),
    ("mintThankByAuthor: автор зовёт сам, 🙏 ему и 🙌", 125_039),
    ("mintThankByAuthor: подписанное согласие автора приносит другой", 133_225),
    ("mintRaise: один ✋ (снимок газа Signals от 20.12)", 84_470),
    ("mintShake: один 🤝, аккаунт зовёт сам, путь из трёх Shake'ов (снимок газа Signals от 20.12)", 104_761),
    ("donate в USDC, первый взнос с 🙏🙌", 291_524),
    ("donate, следующий взнос того же адреса", 172_948),
    ("donate giver'а за себя, первый, с его 🙌", 218_217),
    ("donateV3, обмен через один пул", 427_618),
    ("donateV4, обмен через один пул", 374_554),
    ("tip, прямой путь (снимок газа Tip)", 107_750),
    ("tip, один Shake", 153_954),
    ("tip, три Shake'а", 245_668),
    ("👎 giver'у, оплата donee", 176_888),
    ("👎 giver'у, из засчитанного", 141_640),
    ("👎 raiser'у с распиской, оплата donee", 204_713),
    ("👎 raiser'у с распиской, из засчитанного", 169_464),
    ("газ в USDC через paymaster Circle: прибавка к каждому действию (замер на Base Sepolia, 29.11)", 180_400),
    ("то же, первое действие адреса: его делегирование EIP-7702, ещё сверху", 62_000),
    ("слово 👍 другому, модель варианта Б, первое", 76_947),
]
print("\n| Действие | Газ | Base | Ethereum сегодня | Ethereum при 30 gwei |\n|---|---|---|---|---|")
for name, gas in COSTS:
    ru = lambda v, n: f"${v:.{n}f}".replace(".", ",")
    print(f"| {name} | " + f"{gas:,}".replace(",", " ") + f" | {ru(usd(gas, BASE_GWEI), 4)} | {ru(usd(gas, ETH_GWEI_TODAY), 4)} | {ru(usd(gas, ETH_GWEI_BUSY), 2)} |")
print("fails:", fails)
