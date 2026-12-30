# Counts

What leaves a person's device for whoever keeps the site: numbers. Which screen was opened, which step was taken, which of the app's own reasons stopped an action, where its code broke, how fast it was. No number names a person or a Hand. The app's side is `apps/web/src/count.ts`, the server is `@ahand/count` (`apps/count`), one function over one small store, and what both sides may say is one file, `apps/count/src/shape.ts`.

## One event

One event is the body of one `POST /api/count` to the site the page came from:

```
{"name":"not-sent","screen":"raise","build":"0123456789ab","detail":"rejected"}
```

| Field | What it may be |
|---|---|
| `name` | one of `EVENTS`, below |
| `screen` | the screen's name in the app's route table (`SCREENS`: `raise`, `hand`, `my`…), never its address |
| `build` | the first twelve characters of the commit the page was built from |
| `detail` | for some names, one word of that name's own list |
| `place` | for a crash, the first place of the stack inside the build: `assets/<script>.js:line:column` |

| `name` | When | `detail` |
|---|---|---|
| `seen` | a screen was opened | |
| `hand-opened` | a Hand was read from Core and stands on its own screen | |
| `raise-begun`, `raised` | the first word of a Hand was typed. The raise landed | |
| `answer-begun`, `answer-sent` | the first word of an answer was typed. The answer was signed | |
| `answer-delivered`, `answer-late` | enough relays hold the answer within a minute. A minute passed and they do not. A page closed before either says neither | |
| `passed` | a Shake was made into a link | |
| `thank-begun`, `thanked` | Thank was pressed. The thanks landed | |
| `taken-out` | money left by "Take out", or what waited in Core was taken | |
| `logged-in` | someone logged in by their own press | `email`, `social`, `passkey`, `farcaster`, `wallet` |
| `not-sent` | an action did not go, or was lost | the app's reason (`SEND_FAILURES`): `rejected`, `refused`, `dropped`, `short-gas`… |
| `crash` | an error nothing caught, or a screen that stopped. The same one is counted once in a visit | the error's class, if the language or the browser defines it, else `other` |
| `lcp`, `inp`, `cls` | once, as the page is first put away, where the browser measures it | `good`, `fair`, `poor`, by web.dev's limits (`LIMITS` in `apps/web/src/count-speed.ts`). INP is the slowest press of the visit |

`readEvent` is the one check, run by the page before it sends and by the server before it counts: a word that is on no list, a missing field or an extra one, and the event is nothing. So there is no field in which a link, a Hand's number or words, a reward, an address, a transaction, an error's message or anything typed could stand. Whether a Hand is public, unlisted or hidden is never said. An event names no visit, no visitor and no other event, and the device keeps nothing to count by.

## When nothing is sent

- A build whose configuration does not say `"count": true`. The code is then not in it. A stand counts only when asked to (`up --count`, for the guard), and its numbers are answered by the test.
- `ahand.html` and `exit.html`, whatever the configuration.
- A browser that asks not to be tracked: Global Privacy Control or Do Not Track. The screen that stopped does not offer to send its details there either.
- After the server answered that it did not count, until the page is loaded again.

An event goes when the page is idle, one at a time, or all that wait as the page is put away. The app never waits for one and never says anything of it. One that fails is lost. Where numbers leave, the person's sheet says so in one line under "Settings", once that row is opened.

## What the server keeps

One counter a day for each combination, `name|detail|place|screen|build`, in one sorted set a day (`ahand:count:2026-12-14`, by UTC). The build is kept for a crash alone, and a login is kept without its screen. No time finer than the day, no IP address, no user agent, and the function writes no log line. The set's order is of its numbers and the alphabet, so it does not tell what came first. Its key ends 400 days after that day's midnight (`KEEP_COUNTS_DAYS`), whenever its events came, so neither does that tell a moment. A crash of another build than the server's own, a tab left open or a page the browser kept, is counted as `older` and without its place, and a place must be in a script of this very build.

Anybody can send an event, so the numbers can be inflated and are no proof of anything. What they cannot do is grow without end: a day takes 5 000 events (`MAX_EVENTS`) and the rest of it is not counted. The function then answers 429, the app sends nothing more on that visit, and an instance of the function that was told the day is full does not ask the store again that day.

On a day with few people the numbers can still say something of one of them. Raises and thanks stand on the chain with their account, their Hand and their day, so where a day has one raise, its one login by passkey, its one refusal and its one crash are most likely the same person's, and where one Hand is open, the day's one answer went to it. Keeping the build for crashes alone, and a login without its screen, makes them say less, not nothing.

The site's host sees each request as it sees any other: an IP address, a moment and the path `/api/count`, beside the same address's other requests. It does not log bodies. The store (Upstash) sees each command as it comes, with the function's own address and never a visitor's, so whoever watches the store at that moment sees a counter move.

## The details of a crash

A counter says where the code broke and not how. On the screen that stopped a person can press "Send the details". That sends nothing yet: it shows the text that would leave, and a field for their own words. The second press sends that text as it stands, to `/api/count/details`:

```
TypeError
assets/index-BwX1.js:1:2345
build 0123456789ab
Chrome 143

I pressed Thank and it stopped
```

The error's class, up to ten places of its stack inside the build, the build, the browser's name and major version, the person's words. Links, keys, accounts and hashes as `0x…`, names in `.eth` and words with `@` are cut out of the words before they are shown (`ownWords` in `apps/web/src/count-crash.ts`). The rest stays as typed, a name or a phone number too: the person reads it before it goes. The error's message is not in it. The server takes a text of this shape alone (`readDetails`), keeps at most fifty a day (`MAX_DETAILS`) for thirty days (`KEEP_DETAILS_DAYS`), under the day and nothing finer, in no order of coming, then says no. Anybody can fill those fifty, and then a person reads that it could not be sent.

## The store

Redis over REST, as Upstash serves it: a command is a JSON array in a POST. Two variables of the site's host name it, by the names Upstash gives them:

| Variable | What it is |
|---|---|
| `UPSTASH_REDIS_REST_URL` | the database's REST address |
| `UPSTASH_REDIS_REST_TOKEN` | its token; the function needs the one that may write |

Without either the function answers 503 and the app sends nothing more on that visit. One event is one request with one short script of two commands in it. Upstash's free plan, read on 2026-12-14, takes 500 000 commands a month and 250 MB, and its pages do not say whether the commands inside a script are counted apart. Were they, a month of full days takes about 470 000. A visit sends about ten events, so a day has room for some 500 visits; on a paid plan raise `MAX_EVENTS`. A full day of places that are all different takes about 1 MB, so most of a year of nothing else would fill the space. Past either limit the store refuses, the function answers 502 and the counts have a gap.

A limit by IP address in the host's firewall goes with it, over `/api/count` and `/api/count/details`, as a rule of its own. At a hundred requests a minute one address needs fifty minutes to fill a day and lose its counts, and without a rule as long as it takes to send them. It must not be the rule of `/api/notify`. People on one Wi-Fi share an address, and a room of them counting would use up what their notifications need ([the public test deployment](public-test-deployment.md#counts-the-count-server-as-a-vercel-function)).

## Reading them

```
UPSTASH_REDIS_REST_URL=… UPSTASH_REDIS_REST_TOKEN=<the read-only token> bun run count 14
bun run count details
```

The first prints the last days, seven unless told otherwise: screens, steps as funnels, logins, what was not sent by screen and reason, speed, crashes by build, and which days were full. Each number is how many times, never how many people: a step can be higher than the one before it. The second prints the texts people sent. The tool only reads, so it is given the read-only token.

## Checks

- `apps/count/tests/count.test.ts`: every event of the lists passes and nothing else does, what is kept of a request, the bound on a day. `apps/count/tests/redis.test.ts` runs the store's script on a real Redis where `redis-server` is installed.
- `apps/web/tests/count.test.ts`: what the page sends and when it sends nothing, an error's class and places, the person's words.
- `apps/web/tests/guards/secrets.test.ts`: one module speaks to the count server, with a checked event or a text shown first.
- `apps/web/tests/vercel.test.ts`: the function alone under node, and no counting code in `ahand.html` and `exit.html`.
- `tests/e2e/guards/hygiene.spec.ts`: every body a whole life sends is an event of the lists and holds nothing of a link, a Hand, an account, a transaction or a word typed. `tests/e2e/guards/counts.spec.ts`: the browser's refusals, a host with no store, the crash screen.

Licence: `@ahand/count` is AGPL-3.0-only (`apps/count/LICENSE`).
