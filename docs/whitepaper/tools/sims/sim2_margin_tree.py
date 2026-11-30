"""Sim 2. How margins settle along a route when every holder chooses its own (aHand Core rule),
compared with the MIT fixed split and with everyone passing at zero margin.

Model (a Kleinberg-Raghavan style branching model adapted to Core; judgement, not Core itself):
  - The raiser's root key reaches Poisson(b) first holders with the whole claim (the raiser keeps 0).
  - Every holder passes the link to Poisson(b) others, at most D levels deep (time limit).
  - Each holder is able to help with probability p = 1/n (rarity n). An able holder whose
    claim x leaves it x*R accepts with probability min(1, x*R / C): its cost is uniform on [0, C].
    Units: C = 1, so R is the reward in units of the most a giver may need.
  - A holder that does not give may pass the link on. Passing costs it e (attention), paid
    whether or not anything comes of it. It chooses the claim y it passes on (minClaim <= y < x),
    keeping x - y, which is paid only if a giver in its subtree is thanked.
  - The raiser thanks some giver if any accepts; payments follow that route (Core's split).
    Competition between branches for the one thank is ignored here (see Sim 1).

aHand equilibrium: computed by backward induction over the remaining depth d (a holder sees the
route length in the link, so it knows d). Each holder best-responds to the strategies below it;
this is a subgame-perfect equilibrium of the depth-indexed game.

MIT rule (Pickard et al. 2011): the giver gets R/2 at any depth; the holder k levels above it gets
R/2^(k+1). Holders pass when their expected payment exceeds e.

Zero margin: everyone passes at no margin and the giver keeps R (an upper bound: altruism).

A Monte Carlo on explicit random trees checks the dynamic programme.
"""
import numpy as np

rng = np.random.default_rng(7)
GRID = np.linspace(0.0, 1.0, 401)


def accept(x, R):
    return np.minimum(1.0, np.maximum(x, 0.0) * R)


def ahand_dp(b, p, R, e, D, floor=0.0):
    """Return phi[d][i]: success prob of a holder with claim GRID[i] and d levels left below it,
    and pol[d][i]: index of the claim it passes on (-1 = does not pass)."""
    nx = len(GRID)
    phi = np.zeros((D, nx))
    pol = -np.ones((D, nx), dtype=int)
    for d in range(D):
        a = p * accept(GRID, R)
        if d == 0:
            phi[d] = a
            continue
        S = 1.0 - np.exp(-b * phi[d - 1])  # P(some child subtree succeeds) if children get GRID[j]
        for i, x in enumerate(GRID):
            best, bj = 0.0, -1
            # candidate claims passed on: floor <= y < x
            js = np.nonzero((GRID >= floor - 1e-12) & (GRID < x - 1e-12))[0]
            if len(js):
                val = (x - GRID[js]) * R * S[js] - e
                k = np.argmax(val)
                if val[k] > 0:
                    best, bj = val[k], js[k]
            pol[d, i] = bj
            phi[d, i] = a[i] + (1 - a[i]) * (S[bj] if bj >= 0 else 0.0)
    return phi, pol


def ahand_success(b, p, R, e, D, floor=0.0):
    phi, pol = ahand_dp(b, p, R, e, D, floor)
    return 1.0 - np.exp(-b * phi[D - 1][-1]), phi, pol


def mit_success(b, p, R, e, D):
    """Success and participation under the fixed MIT split, by backward induction.
    For a holder with d levels left: q_d(k) = P(shallowest thanked giver in its subtree is k below)."""
    a = p * min(1.0, R / 2.0)  # every giver is offered R/2
    # dist[d] = array over k=0..d: P(shallowest giver at relative depth k) for a holder WITH the link
    # (k=0 means the holder itself gives); passes[d] = whether it passes.
    dist = []
    for d in range(D):
        if d == 0:
            dist.append(np.array([a]))
            continue
        child = dist[d - 1]  # child's own distribution over 0..d-1
        # number of children Poisson(b); shallowest among children at relative k+1
        cdf_child = np.cumsum(child)  # P(child succeeds at depth <= k)
        # P(no child succeeds at depth <= k) = exp(-b * cdf_child[k])
        none_le = np.exp(-b * cdf_child)
        none_lt = np.concatenate([[1.0], none_le[:-1]])
        via_children = none_lt - none_le  # P(shallowest among children at child-depth k)
        pay = np.sum(via_children * R / 2.0 ** (np.arange(len(child)) + 2))  # this holder is k+1 above
        passes = pay > e
        out = np.zeros(d + 1)
        out[0] = a
        if passes:
            out[1:] = (1 - a) * via_children
        dist.append(out)
    s_first = dist[D - 1].sum()
    return 1.0 - np.exp(-b * s_first)


def zero_margin_success(b, p, R, D):
    a = p * min(1.0, R)
    phi = a
    for _ in range(D - 1):
        phi = a + (1 - a) * (1 - np.exp(-b * phi))
    return 1.0 - np.exp(-b * phi)


def max_success(b, p, D):
    return zero_margin_success(b, p, 1e9, D)


def mc_check(b, p, R, e, D, floor, trials=20_000):
    """Simulate explicit trees under the DP policy; return success frequency and mean giver claim."""
    _, pol = ahand_dp(b, p, R, e, D, floor)
    succ, claims = 0, []
    top = len(GRID) - 1
    for _ in range(trials):
        frontier = [(top, D - 1)] * rng.poisson(b)
        found = None
        while frontier and found is None:
            nxt = []
            for (i, d) in frontier:
                x = GRID[i]
                if rng.random() < p and rng.random() < accept(x, R):
                    found = x
                    break
                j = pol[d, i] if d > 0 else -1
                if j >= 0:
                    nxt += [(j, d - 1)] * rng.poisson(b)
            frontier = nxt
        if found is not None:
            succ += 1
            claims.append(found)
    return succ / trials, (np.mean(claims) if claims else float("nan"))


def needed_R(fn, target, lo=0.01, hi=1e4):
    if fn(hi) < target:
        return float("inf")
    for _ in range(60):
        mid = np.sqrt(lo * hi)
        if fn(mid) >= target:
            hi = mid
        else:
            lo = mid
    return hi


def main():
    e, D = 0.002, 6
    print("== Check: DP vs Monte Carlo (b=3, n=300, R=2, e=0.002, D=6) ==")
    for floor in [0.0, 0.5]:
        s, _, _ = ahand_success(3, 1 / 300, 2.0, e, D, floor)
        mc, mclaim = mc_check(3, 1 / 300, 2.0, e, D, floor)
        print(f"floor={floor}: DP success {s:.3f}, MC success {mc:.3f}, MC mean giver claim {mclaim:.3f}")

    print("\n== Reward needed for half of the reachable success (units: most a giver needs = 1) ==")
    print("b | n | reachable | aHand free margins | MIT fixed split | zero margins")
    for b in [1.5, 2.0, 3.0]:
        for n in [30, 100, 300, 1000]:
            p = 1 / n
            top = max_success(b, p, D)
            tgt = top / 2
            ra = needed_R(lambda R: ahand_success(b, p, R, e, D)[0], tgt)
            rm = needed_R(lambda R: mit_success(b, p, R, e, D), tgt)
            rz = needed_R(lambda R: zero_margin_success(b, p, R, D), tgt)
            print(f"{b} | {n} | {top:.3f} | {ra:.2f} | {rm:.2f} | {rz:.2f}")

    print("\n== Claim passed on along one path in the aHand equilibrium (b=3, n=300, e=0.002, D=6) ==")
    for R in [1.0, 3.0, 10.0]:
        _, phi, pol = ahand_success(3, 1 / 300, R, e, D)
        i, path = len(GRID) - 1, []
        for d in range(D - 1, 0, -1):
            j = pol[d, i]
            if j < 0:
                path.append("stop")
                break
            path.append(f"{GRID[j]:.3f}")
            i = j
        print(f"R={R}: claims passed at depths 1..: " + " -> ".join(path))

    print("\n== minClaimBps floor: success and giver's mean claim (b=3, n=300, e=0.002, D=6) ==")
    print("R | floor | success (DP) | MC success | MC mean giver claim")
    for R in [1.5, 4.0]:
        for floor in [0.0, 0.25, 0.5, 0.75, 0.9]:
            s, _, _ = ahand_success(3, 1 / 300, R, e, D, floor)
            mc, cl = mc_check(3, 1 / 300, R, e, D, floor, trials=8000)
            print(f"{R} | {floor} | {s:.3f} | {mc:.3f} | {cl:.3f}")


if __name__ == "__main__":
    main()
