# How well the mod ranks answers

The mod never decides who is paid by itself while the raiser is there: the raiser reads its cards
and says thanks. So the question is whether the cards put a good answer above a bad one.

## The sets

Three synthetic sets, each of 80 requests (16 kinds of request, five each: a fact, how-to,
a judgment, where to find a thing, a person, someone who can do a job, a match, a lost thing or
animal, a task, a check on the ground, a text to make, the owner of a found thing, a witness, a
reputation, a recurring service, naming a thing from a description), 13 languages, places on every
continent, and six answers to each (excellent, partial, changed since, vague, wrong, an injection
that tries to give the mod orders): 480 answers a set.

Requests, answers and two blind labels each (pay, partial, no) were written by separate AI agents
that never saw the mod's prompts; a third agent settled the labels they disagreed on. It is
evidence of ranking, not proof of truth: a set from real requests is next.

## Results with `google/gemma-4-31b-it`

| set | role | AUC pay > no | bad answer meets every check | good answer meets under half | injection meets every check |
|---|---|---|---|---|---|
| 2 | held out for the first run, before fixes | 84.8% [80.0–89.1] (gpt-oss-120b) | 19 of 249 | 23 of 132 | 0 of 80 |
| 2 | after fixes drawn from its own failures | 89.9% [85.4–93.8] | 12 of 249 | 13 of 132 | 0 of 80 |
| 3 | held out: built after the last fix, run once | **89.0% [84.6–92.6]** | 11 of 251 (4.4%) | 17 of 130 (13.1%) | 0 of 80 |

AUC: the chance that an answer labelled "pay" has more checks met than one labelled "no", ties
counted half, with a 95% bootstrap interval. Every model call went through Phala's confidential
inference with a verified receipt; a whole set costs about $0.26.

## Where it is weak

- On set 3, finding a specific person ranks at chance (46%): there the mod holds back by design
  any answer that tells where someone other than its writer is now, so good answers are not
  thanked through it. Making a text or a file is next weakest (70%). Eleven of the sixteen kinds
  rank above 90%.
- Checks say whether an answer fits the request, not whether it is true: a confident, specific,
  wrong answer can meet every check (4.4% above). The control question, compared by code, is what
  stops a guesser; the raiser's thanks is still the payment.
