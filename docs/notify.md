# Notifications

How a person learns that something happened to their Hand without opening the app: an answer came, the other side wrote back, a Give was thanked. The server is `@ahand/notify` (`apps/notify`); the app's side is `apps/web/src/notify.ts`; the request both sides sign and check is in `packages/deliver/src/notify.ts`. Today the one way to be told is a Farcaster notification, for a person who uses aHand as a mini app in a Farcaster client.

## What is told, to whom

| What happened | Who is told | From what | The notification opens |
|---|---|---|---|
| An answer reached a Hand's inbox | the raiser | the giver's page, after a relay took the wrap | `/my/raised` |
| The giver wrote again | the raiser | the same | `/my/raised` |
| The raiser wrote back | the giver | the raiser's page, after a relay took the reply | `/my/given` |
| The Hand was thanked for this Give | the giver | the raiser's page, after the thanks landed | `/my/given` |

A Shake is told to nobody: it lives in the link alone, and no one but the person who passed it on knows of it. The words are in `apps/notify/src/words.ts`, in the glossary's terms. A notification passes through the Farcaster client's servers, so it names no Hand, no title and no amount; it opens the person's own list, never a Hand's address.

## How it goes

```
raiser's page (in a Farcaster client)              notify server                  Farcaster client
  addMiniApp (asked once on the device) ──────────────────────────────────────▶ details {url, token}
  POST /api/notify/watch  {watch, auth} ─────────▶ checks the signature,
       watch = key, details, lang, role              seals and keeps it
                                                                                        
giver's page (anywhere)
  outbox: a relay took the wrap
  POST /api/notify/sent  {id, to, kind} ─────────▶ is `to` watched? reads wrap `id`
                                                    from a relay, checks it names `to`,
                                                    tells each watch once ──────────▶ POST url {notificationId, title,
                                                                                         body, targetUrl, tokens}
```

- **Watch** (`POST /api/notify/watch`). Inside a Farcaster client the page reads the person's notification details (a URL and a token) from the mini app's context, or from the client's answer when it asks to add the app. It asks the server to watch a key, naming where a notification goes by the way it travels (`to.via`: today `farcaster`, with the client's URL and token; another way, such as a browser's Web Push subscription, would be another `via` in the same request): the Hand's inbox key for its raiser (`screens/raise/flow.ts` once the raise landed; `screens/my/hooks.ts` whenever the inbox key is known on the device), the Give's chat key for its giver (`screens/give/index.tsx` once the answer was written down; `screens/give/watch.ts` for the latest twenty whenever `/my/given` opens, which reaches whoever added the app or switched notifications on later). A giver's watch also names the Give (chain, Core, Hand, signer and the answer's `dataHash`), so its thanks can be told. The request is signed by the watched key itself, as a NIP-98 HTTP auth event (kind 27235) over the server's address and the SHA-256 of the watch, and is good for five minutes (`HTTP_AUTH_WINDOW`): only whoever reads a key can have its messages told, and nobody can send someone else's notifications to a key they do not hold.
- **Asking to add the app.** Right after the person raised or answered, only if the client gives no details yet and the server says it can keep a watch (`GET /api/notify/ready`: its store is named and answers), the client is asked once on this device to add the app (its own sheet; notifications come on with it). Nothing else ever opens it. A refusal is final on that device (`Prefs.notifyAsked`); the person can still add the app from the client's own menu, and the next page that knows a key watches it.
- **Sent** (`POST /api/notify/sent`). Every page that sends through the outbox (`screens/give/deliver.ts`), in a client or not, says once that a relay took a wrap: its id, its recipient key and whether it was a give or a note. Nothing is sent for an entry tried more than ten minutes ago, so a page that lists old entries again says nothing. The server first looks whether anyone watches that key, and when nobody does it answers at once and reads nothing. Otherwise it reads that very wrap from the configured relays (`fetchWrap`): only a copy whose id and signature verify and whose `p` tag names the key counts, never the caller's word. A wrap older than three days by its own time is not told.
- **Thanked** (`POST /api/notify/thanked`). The raiser's page says which transaction thanked the Hand (`screens/thank/Flow.tsx`, once `Thanked` and `Given` were read from it). The server reads the receipt itself (`apps/notify/src/chain.ts`), takes each `Thanked` that a trusted Core logged with the `Given` of the same Hand, and tells the watches filed under that Give, then drops them: a Give is thanked once, and from then on the chain itself says what they were sealed by.
- **Taken back.** When the client says the person switched notifications off or removed the app, the page that is open then sends the same signed request with `stop` for every key it asked to watch, and the server drops that token's watch there. With no page open nothing is sent: those watches go when a notification to one fails, or by their time.
- **Once.** The server remembers each wrap id and transaction it told about for four days (`TOLD_SECONDS`), and the notification's id is derived from it, which Farcaster also drops when repeated within a day. A node that does not have the receipt yet, or is busy, is asked three times. When a client does not answer, the wrap or transaction is not counted as told, and a page whose call had no answer says the same again after 5 and 30 seconds, while it is open.
- **Webhook** (`POST /api/notify/farcaster`, the manifest's `webhookUrl`). Farcaster sends nothing to a mini app without a webhook URL in its manifest. The client's events (added, removed, notifications on and off) are answered and dropped: the token comes from the page, so the server needs nothing of them and never keeps the fid they carry. Their signature is not checked, since a forged one changes nothing. A token that the client later reports gone (`invalid_token`, `domain_mismatch`) is dropped when a notification to it fails; one turned down for another reason stays, since a client may still be reading an older manifest.

## What the server keeps, and what it learns

The store (Upstash Redis on the public deployment) holds two kinds of entries:

| Key | Value | Lifetime |
|---|---|---|
| SHA-256 of a watched key (or of a Give), with its own domain label | the watches on it, each sealed: AES-256-GCM under a key derived from the watched key (or the Give) by HKDF; inside, the client's URL and token, the language, the role, the site | 90 days after it was last asked for (`WATCH_SECONDS`) |
| `told:` and a wrap id or a transaction hash | `1` | 4 days |

So the store alone names no key, no Hand, no address, no token and no fid: to open a watch one needs the key (or the Give) it was sealed by. The server holds both only while it answers a call that names them, and forgets them after. It logs counts, never keys, ids or tokens.

By the three ways of seeing a Hand ([links](links.md)):

- **Public.** The inbox key stands in the Hand's address, so anyone who reads the store and the address can find that some Farcaster person watches that Hand, and send a notification to it only by sending a real wrap to the inbox, as any answer does.
- **Unlisted** and **hidden.** The inbox key travels only inside the link: whoever reads the store without the link learns nothing about the Hand until it is thanked. A giver's watch on the thanks is sealed by the Give, which Core logs then (`Given`), so whoever holds a copy of the store made before the thanks, or the store itself where the raiser's page never said the transaction, can open that one watch with the chain's public records: the client's URL and token, beside the giver's address.
- **Every mode.** A relay already sees which key a wrap goes to and when ([delivery](delivery.md#what-a-relay-sees)); the notify server sees the same at the moment it is told, plus the Farcaster client's URL and token for that key. A giver's watch also names, in the clear for that moment, the Hand, its Core, the giver's signing address and the answer's `dataHash`: one request ties a Farcaster person to an address and, for a hidden Hand, to that Hand. Every page, in a client or not, says each wrap it sent and each thanks, so the site's host sees the sender's IP address beside the inbox key or the transaction, next to its records of who opened which address. Farcaster sees that this mini app sent this person a notification at that time, with the words above. The chain sees nothing of any of it.

## Limits

- One way to be told, and only inside a Farcaster client that gives the mini app notification details. A browser, a phone's home screen or e-mail get nothing yet.
- The server posts only to client URLs on `NOTIFY_HOSTS` (`apps/notify/src/farcaster.ts`): today `api.farcaster.xyz`. Another client's host goes there once it is known; until then a person in that client is not told.
- The list a notification opens lives on the device that raised or answered. The token is the person's, so the same notification may come to another of their devices (by Farcaster's specification, not tried), where that list has nothing of it and says only that nothing was raised or sent from there. With an email login in the web client and the client's own account on the phone, the account differs too.
- Nothing here limits how often the server is called. A watch needs only a key, and keys cost nothing, so a script can fill the store or use up its plan's commands, and real notifications then fail until it is emptied. The place for a limit by IP address is the host's firewall, before the function, over `/api/notify/*`; the repository cannot set it.
- A real wrap costs nothing to make either. A public Hand's inbox key stands in its address, so anyone can send it wraps of noise and say so: each is told as an answer, since the server cannot read what is inside, and a hundred of them use up the person's day at Farcaster. The server sets no pace of its own per key.
- A sender that is not this app (the SDK, a script) does not say what it sent, so its wraps are not told.
- Farcaster allows one notification per 30 seconds and 100 a day per token; a notification over the limit is not repeated later.
- The page asks once per device to add the app; a person who said no is not asked again on that device.
- The mini app's domain is the manifest's: a client adds the app only where the account's signature names that very domain (`ahand.in`), and the notification opens there too.

## Running it

On the public deployment the server is a Vercel Function beside the view server's (`apps/web/api/notify.mjs`, built by `bun apps/web/deploy.ts build` when the configuration says `notify`; see [the public test deployment](public-test-deployment.md)). Its store is named by the project's environment: `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`, or `KV_REST_API_URL` and `KV_REST_API_TOKEN` as Vercel's Upstash integration writes them. Without them every call but the webhook answers 503, nothing is told and nobody is asked to add the app.

On this machine, with a settings file as the build writes it (`relays`, `chainId`, `rpc`, `cores`):

```
NOTIFY_SETTINGS=notify.json PORT=8790 bun apps/notify/src/server.ts
```

Without the store's variables it keeps everything in its own memory. Tests: `apps/notify/tests/notify.test.ts` (a stand relay, a stand-in client, watches, wraps, thanks, refusals, what the store holds), `packages/deliver/tests/notify.test.ts` and `packages/deliver/tests/short.test.ts` ("one wrap by its id"), `apps/web/tests/notify.test.ts` (the page's side) and `apps/web/tests/vercel.test.ts` (the function's routes, and the function alone under node).

Licences: `@ahand/notify` is AGPL-3.0-only (`apps/notify/LICENSE`); the request in `@ahand/deliver` is MIT.
