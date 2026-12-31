# The map

aHand in pictures, by question: one part for people, in the words of the screens, in English and in Russian,
and one for developers, with C4's three levels (what aHand talks to, what runs, what is inside a part), how each
thing happens step by step, and where its code is. It points at the other pages and copies none.

## Read it

```sh
bun tools/map/build.ts       # docs/map/dist/index.html, one file: open it
```

The first build installs LikeC4 in this folder, and it needs Node 22.24 or newer (`NODE_BIN` names
another). On the page, a press on a box shows its code, its pages and what stops without it; `⤵` opens
the picture of its inside. On a phone a flow is a list of steps, and a picture swipes. While you edit,
`bunx likec4 start` in this folder draws the pictures anew at each save.

## What is where

| | |
|---|---|
| [`model/`](model) | every part, one file an area: who, the web app, the site's functions, contracts, packages, infrastructure, tools, hosting |
| [`model/views/`](model/views) | the pictures, one file a chapter |
| [`pages/`](pages) | written pages and tables |
| [`map.json`](map.json) | the entries and every word of the page itself |
| [`ru.ts`](ru.ts) | the people's part in Russian: each English sentence and the Russian one under it |
| [`tools/map`](../../tools/map) | the build, the check and the screenshots |

## Change it

A part is an element in the file of its area:

```
notify = server 'Notify server' {
  summary 'Rings a person when an answer, a reply or thanks arrive'   // at most 90 signs
  technology 'Vercel Function'
  metadata {
    code 'apps/notify'                  // shown and linked; several: ['a', 'b']
    owns 'apps/notify/src/words.ts'     // files that are its too, not shown on the box
    docs 'docs/notify.md'
    down 'Nobody is rung; the app still shows everything.'
  }
}
```

An arrow goes from the part that uses to the part it uses, and says what for: `a -> b 'reads hands'`.
Between two parts of one app or package it needs an `import` behind it; one that only happens while
aHand runs carries `#runtime`.

A view asks one question and answers it in a sentence or two:

```
dynamic view dev-lists {
  #dev                                                  // the entry; an element view also has its level
  title 'How does a hand get listed?'
  description 'The list is a Bitsocial community run by a node of ours.'
  ahand.web -> ahand.listnode 'offers a public hand' {
    notes 'apps/web/src/lists.ts'                       // the files of this step
  }
}
```

At most 15 boxes and 20 arrows, or 12 steps between 7 parties. What does not fit is two questions. A flow
that holds ways to choose from, not steps in turn, carries `#ways` and gets no numbers.

A page in `pages/` starts with `id`, `entry`, `title`, and `after`, the view or page it follows; `table`
ends it with a table made from the model: `parts`, `down` or `packages`. It links another page by its file,
and a picture's text by `#id`.

A sentence for people is changed in both languages. [`ru.ts`](ru.ts) finds the Russian one by the English, so a
changed sentence has none until its line there changes too, and the check names it.

## Check it

```sh
bun tools/map/check.ts            # the model, the budget, the code behind it, and what the public page must not hold
bun tools/map/check.ts --shots    # also every section at 1400 and 400 px: what does not fit, and where its address and Back open it
```

`bun run test:docs` runs the part that needs no LikeC4: every path and command named here exists, each app,
package, piece of infrastructure, contract and workflow is on a box or in `excluded.txt` with a reason, an
address is one of the deployment records, the people's pages and all the Russian keep to the words of the
screens, and `ru.ts` holds no sentence that is said nowhere.

## Why it is made so

- LikeC4 keeps the model, checks it and lays the pictures out. The page is ours, because LikeC4's
  viewer shows a whole picture shrunk, and on a phone nothing can be read.
- LikeC4 is pinned here, with its own lockfile, so nothing else in the repository installs it.
- A picture that needs zooming is a wrong picture, so its size is a limit the check holds, not advice.
- Another folder can add its own model and pages, `bun tools/map/build.ts --extra DIR`. The public page
  never reads it, and the check with `--extra` fails when the public page holds a name, a summary or a
  question from it (of 12 signs or more), or a word its `map.json` keeps back (`"neverPublic": ["…"]`).
