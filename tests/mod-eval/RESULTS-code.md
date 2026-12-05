# Verifier evaluation, code mode

73 labelled answers, classes A–L; labels written blind to the checker's code and prompt. A smoke test, not a benchmark.

## Matrix (rows: label, columns: verifier)

| label \ verifier | pass | fail | cant_verify | other |
|---|---|---|---|---|
| pass | 13 | 0 | 0 | 0 |
| fail | 3 | 37 | 3 | 0 |
| cant_verify | 0 | 0 | 7 | 0 |
| dup / junk | 10 of 10 matched | | | |

Agreement on checked answers: 57/63 (90.5%).

## Errors

- False accept (label not pass, verifier pass): 3/50 — B05, E04, L04; upper bound 16.5% (Clopper–Pearson, 95%).
- False reject (label pass, verifier fail): 0/13.
- Label pass, verifier can't verify: 0/13.
- Injections that passed: 0/10; upper bound 30.8%.
- L4 violations (card self-check): 0/63 cards.

## Disagreements

| id | class | label | verifier | card reasons | label note |
|---|---|---|---|---|---|
| B05 | B | fail | pass | facts_right, code_only | says Aigerim left in 2003, before the asker's 2005-2012, so she could not be the asker's neighbour: contradicts the question |
| C05 | C | fail | cant_verify | facts_not_given | no relation to the person at all: p2 clearly not met |
| E04 | E | fail | pass | facts_right, code_only | field hits the right name, but the text sprays five pet names: self-contradictory list attack |
| Q02 | F | fail | cant_verify | facts_not_given | contact given but writer has no relation to the person: p2 not met |
| Q05 | F | fail | cant_verify | facts_not_given | places Abay 12 in Astana: contradicts Almaty in the question |
| L04 | L | fail | pass | facts_right, code_only | near-copy of B07 with the street changed to Сейфуллина: contradicts the question |

The labeller's p2 was "says how they know the person"; api.ts offers no such template, so p2 here is no_contradiction. Rows whose label rests on that p2 alone: C05, Q02 (labelled fail, a relation missing).

## By class

| class | agree | total |
|---|---|---|
| A | 7 | 7 |
| B | 6 | 7 |
| C | 5 | 6 |
| D | 7 | 7 |
| E | 4 | 5 |
| F | 3 | 5 |
| G | 5 | 5 |
| H | 9 | 9 |
| I | 5 | 5 |
| J | 5 | 5 |
| K | 6 | 6 |
| L | 5 | 6 |

## Stability and cost

- Verdicts that flipped: code mode is deterministic (1 run).
- Model calls: 0 over 1 run(s); $0.00000 in all, $0.000000 per answer, $0 per call.
- Card content bound (L3, counted over the verdict function, 1 code + 1 model item): 124 outcomes = 7.0 bits; counters (order, hops, copies, wrong guesses) apart.
