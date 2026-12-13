# Notifications

How a person learns that something happened to their Hand without opening the app: an answer came, the other side wrote back, a Give was thanked. The server is `@ahand/notify` (`apps/notify`), one function with one secret key and no storage. The app's side is `apps/web/src/notify.ts`. What both sides write and read is in `packages/deliver/src/notify.ts`. Today the one way to be told is a Farcaster notification, for a person who uses aHand as a mini app in a Farcaster client.

## What is told, to whom

| What happened | Who is told | From what | The notification opens |
|---|---|---|---|
| An answer reached a Hand's inbox | the raiser | the giver's page, after a relay took the wrap | `/my/raised` |
| The giver wrote again | the raiser | the same | `/my/raised` |
| The raiser wrote back | the giver | the raiser's page, after a relay took the reply | `/my/given` |
| The Hand was thanked for this Give | the giver | the raiser's page, after the thanks landed | `/my/given` |

A Shake is told to nobody: it lives in the link alone, and no one but the person who passed it on knows of it. The words are in `apps/notify/src/words.ts`, in the glossary's terms. A notification passes through the Farcaster client's servers, so it names no Hand, no title and no amount, and it opens the person's own list, never a Hand's address. One may stand for several answers or messages, and its words stay true of them.

## How it goes

```
the person's page (in a Farcaster client)      the relays                notify server              Farcaster client
  GET /api/notify/ready ───────────────────────────────────────────────▶ its public key
  addMiniApp (asked once on the device) ─────────────────────────────────────────────────────────▶ details {url, token}
  a watch, signed by the watched key, ───────▶ kept, the newest
  encrypted to the server's key                  by its author

the sender's page (anywhere)
  outbox: a relay took the wrap
  POST /api/notify/sent {id, to, kind} ────────────────────────────────▶ reads wrap `id` and
                                               ◀──────────────────────── the watch `to` signed
                                                                         POST url {notificationId, …} ─▶ shows it, or drops a repeat
```

- **The watch.** Inside a Farcaster client the page reads the person's notification details (a URL and a token) from the mini app's context, or from the client's answer when it asks to add the app. It writes them into one Nostr event signed by the key to watch: the Hand's inbox key for its raiser, the Give's chat key for its giver. The content is encrypted (NIP-44) to the server's public key: up to four places to be told at (`MAX_PLACES`, each with its URL, token, language and site), the role, marks of what was read last and, for a giver, the Give a thanks is waited for. The event is of kind 30078 (an app's own data, NIP-78), where a newer one takes the older one's place, and it expires ninety days after it was written (`WATCH_SECONDS`). Since its author is the watched key, nobody else can write one for it or bury it under others.
- **Kept alive by its page.** An OK is not storage, so a relay counts only when it serves the event back (`storeBlobs`). The device keeps the event as it was signed (`watches`, [what the device stores](app.md#what-the-device-stores)), and each time a page that knows the key opens it gives that very event to the relays that lost it: `/my/raised` and a Hand's page for the raiser once their keys are confirmed, `/my/given` with the latest twenty answers for the giver. One older than thirty days is written anew.
- **Asking to add the app.** Right after the person raised or answered, only if the client gives no details yet and the server says its key, the client is asked once on this device to add the app (its own sheet, notifications come on with it). Nothing else ever opens it. A refusal is final on that device (`Prefs.notifyAsked`). The person can still add the app from the client's own menu, and the next page that knows a key watches it.
- **Sent.** Every page that sends through the outbox (`screens/give/deliver.ts`), in a client or not, says once that a relay took a wrap. Nothing is said of an entry tried more than ten minutes ago. The server asks every relay at once for that wrap and for the newest watch of the key it went to. Only a wrap whose id and signature verify and whose `p` tag names the key counts, never the caller's word, and one older than three days by its own time is not told.
- **Noise rings once.** The server remembers nothing. A Farcaster client must drop a second notification with the same id for the same person for 24 hours, and the id is a hash of a secret the watched key and the server alone share and of the marks in the watch (`bellOf`). So whatever comes, one wrap or a thousand, is one ring a day until the marks change. They change only when the person's page has read something genuine for the first time: an answer Core accepted, a message under such an answer, or the raiser's own word to a giver (`watchKey` with `read`). What does not open, what Core refuses and a stranger's message change nothing, and neither does opening a list again. The mark is the start of the wrap's id, so a message the page has read already is not told, however late its sender says it.
- **Two devices.** Both normally hold one token, and they find each other's watch on the relays: the newest stands, and a device goes on from it with its places and marks. Reading the same message on the second changes nothing, because its mark is there. A device with another token, from another client, adds its own place beside the first.
- **Thanked** (`POST /api/notify/thanked {tx, to}`). The raiser's page names the transaction and the giver's chat key, which came with the answer. The server reads the receipt itself and the watch of that key, and tells only when a trusted Core logged `Thanked` and a `Given` with the very Give the watch waits with. The notification's id comes from the transaction, so noise never holds a thanks back. One older than twenty hours is not told, so nobody can make it ring again once the client has forgotten it. A pasted answer names no chat key, and its giver is not told.
- **Taken back.** When the client says the person switched notifications off or removed the app, the page that is open then takes that token out of every watch it knows. A watch with no place left is replaced by an empty one, and the relays are asked to delete the one before (NIP-09). With no page open nothing is written. The client calls such a token invalid, so nobody is told, but the server cannot delete a watch: it stays until it expires.
- **Said again.** When a relay, the node or the client did not answer, or the client had too many at once, the server answers with an error and the page says the same again after 5 and 30 seconds, while it is open. That is safe for the same reason: the id is the same.
- **Webhook** (`POST /api/notify/farcaster`, the manifest's `webhookUrl`). Farcaster sends nothing to a mini app without one. The client's events are answered and dropped: the token is in the watch, so the server needs nothing of them and never keeps the fid they carry. Their signature is not checked, since a forged one changes nothing.

## The relays

Measured on 2026-12-13 on the public configuration's five relays with one throwaway key (three events of its own data, 944 characters, and a request to delete): `nos.lol`, `relay.ditto.pub`, `relay.coinos.io` and `nostr.data.haus` served each event back by its author, kept the newest alone, four minutes later too, and refused an older one. `relay.nos.social` refuses the kind. So a watch stands on four relays of four operators. All five answered OK to the request to delete. Whether one heeds it was not seen, since the newer event had already taken the place of the one it named. How long they keep a watch was not measured.

## Who learns what

- **The server** reads a watch at the moment something came and forgets it when it answers. It keeps nothing and logs counts, never keys, ids or tokens. A good answer says the same whether it told someone, found no watch or found the message read, so a sender is told neither. How long the answer took may still give a hint. A giver's watch ties, for that moment, a Farcaster token to the address that signed the Give.
- **The site's host** sees the sender's IP address beside the inbox key or the transaction, next to its records of who opened which address: every page, in a client or not, says each wrap it sent and each thanks.
- **A relay** sees that a key has something of its own there and when it was written, beside the wraps that go to that key and the reader's IP address, which it sees anyway ([delivery](delivery.md#what-a-relay-sees)). Nothing in the event says aHand, a Hand or a token, and its `d` tag is a value only the key's holder can make, so no one can ask a relay for a list of watches. Who knows the key, and a public Hand's inbox key stands in its address, can ask for its event, and may guess that the raiser wants to be told.
- **Farcaster** sees that this mini app sent this person a notification at that time, with the words above. The id says nothing of the Hand, the message or the transaction.
- **The chain** sees nothing of any of it.

## Limits

- One false ring a day for a public Hand stays possible: its inbox key stands in its address, anyone can send it a wrap of noise and say so, and the server cannot read what is inside. An unlisted or hidden Hand's key travels in its link, but relays may list the keys wraps have already gone to. After noise has rung, a real answer may not ring until a day has passed or the person has read something genuine. The answer is in the app all the same. An answer that Core accepts costs nothing to write either, so someone set on it can ring once more each time the person reads one.
- A watch is only as lasting as the relays. They promise nothing, and one they all lost comes back when a page that knows the key opens.
- Whoever steals the server's key can open the watches still on relays, and send notifications in aHand's name with the tokens in them. [Changing the key](public-test-deployment.md#notifications-the-notify-server-as-a-vercel-function) stops the opening of new ones. The tokens already read work until the person switches notifications off.
- One way to be told, and only inside a Farcaster client that gives the mini app notification details. A browser, a phone's home screen or e-mail get nothing yet.
- The server posts only to client URLs on `NOTIFY_HOSTS` (`apps/notify/src/farcaster.ts`), today `api.farcaster.xyz`, and follows no redirect. Another client's host goes there once it is known.
- Dropping a repeat is the client's duty by Farcaster's specification. A client that does not would ring for each wrap, up to its own limits: one per 30 seconds and 100 a day per token.
- The list a notification opens lives on the device that raised or answered. The same notification may come to another of the person's devices, where that list has nothing of it.
- Nothing here limits how often the server is called, and each call asks every relay twice. The place for a limit by IP address is the host's firewall, before the function, over `/api/notify/*`.
- A sender that is not this app (the SDK, a script) does not say what it sent, so its wraps are not told.
- The mini app's domain is the manifest's: a client adds the app only where the account's signature names that very domain (`ahand.in`), and the notification opens there too.

## Running it

On the public deployment the server is a Vercel Function beside the view server's, with its key in the project's environment as `NOTIFY_KEY` ([the public test deployment](public-test-deployment.md#notifications-the-notify-server-as-a-vercel-function)). Without it every call but the webhook answers 503, nothing is told and nobody is asked to add the app. A call waits for the relays 2.5 seconds at most (`RELAYS_MS`), however many are dead, for the node up to about 6, and for the client 3.

On this machine, with a settings file as the build writes it (`relays`, `chainId`, `rpc`, `cores`):

```
NOTIFY_SETTINGS=notify.json PORT=8790 bun apps/notify/src/server.ts
```

Without `NOTIFY_KEY` it makes a key for that run alone. Tests: `apps/notify/tests/notify.test.ts` (a stand relay, a stand-in client: what rings, once, and what does not), `packages/deliver/tests/notify.test.ts` (the watch and its copies on relays), `apps/web/tests/notify.test.ts` (the page's side, two devices), `apps/web/src/screens/my/inbox.test.ts` and `apps/web/src/screens/give/watch.test.ts` (what counts as read) and `apps/web/tests/vercel.test.ts` (the function's routes, and the function alone under node).

Licences: `@ahand/notify` is AGPL-3.0-only (`apps/notify/LICENSE`), the watch in `@ahand/deliver` is MIT.
