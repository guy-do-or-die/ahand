/**
 * Delivery of a give link and of the short thread after it (docs/delivery.md): NIP-17 gift wraps
 * (kind 14 → 13 → 1059, NIP-44 v2) to the Hand's `inbox.n1` key, over a configured list of relays.
 * The SDK stays free of Nostr; everything about it lives here.
 *
 * - `nostrTransport(relays)`: wrap and publish an envelope, with each relay's answer; listen for them.
 * - `openOutbox(transport, store)`: write down before sending, republish the same wrap with growing
 *   pauses, count it delivered at `DELIVERED_ACKS` relays, never drop silently.
 * - `RECOMMENDED_RELAYS`: the measured public relays a configuration starts from.
 * - `newChatKey()`: the giver's random per-Give key, returned to the caller to keep.
 * - `wrapEnvelope` / `unwrapEnvelope`: the NIP-17 layers alone, with every check on the way in.
 *
 * Timestamps here are the machine's (Nostr's), never the chain's; nothing here reads a Hand's expiry.
 */

export type { Envelope, HandRef, Hex, ChatKey, SignedReply } from "./envelope.ts";
export { checkEnvelope, newChatKey, publicKeyOf, sameHand } from "./envelope.ts";
export type { Opened } from "./wrap.ts";
export { GIFT_WRAP_KIND, MAX_WRAP_CHARS, RUMOR_KIND, SEAL_KIND, WRAP_BACKDATE, unwrapEnvelope, verifiedWrap, wrapEnvelope } from "./wrap.ts";
export type { Delivery, GiveTransport, ListenOptions, Meta, RelayAnswer, RelayRead, Sent, TransportOptions, Wrapped } from "./transport.ts";
export { CLOCK_MARGIN, MAX_CHALLENGE_CHARS, MAX_FILTERS_PER_REQUEST, MAX_KEYS_PER_SUBSCRIPTION, MAX_PAGES, MAX_SUBSCRIPTIONS, PAGE_LIMIT, isFinalRefusal, nostrTransport, reasonPrefix } from "./transport.ts";
export type { RelayNote } from "./relays.ts";
export { DELIVERED_ACKS, RECOMMENDED_RELAYS, UNSUITABLE_RELAYS, acksNeeded } from "./relays.ts";
export type { Outbox, OutboxEntry, OutboxOptions, OutboxStore, RelayMark } from "./outbox.ts";
export { openOutbox } from "./outbox.ts";
export type { NostrEvent } from "nostr-tools/pure";
export type { BlobReadOptions, BlobReader, BlobWriteKeys, ShortRelayOptions, Stored, Tended } from "./short.ts";
export { BLOB_LIFETIME, MAX_BLOB_TEXT, blobFilter, blobUntil, fetchBlob, fetchBlobEvent, fetchBlobs, fetchWrap, newBlobSigner, openBlob, sealBlob, storeBlobs, tendBlobs } from "./short.ts";
export type { FarcasterTo, NotifyRole, NotifyTo, ThanksWatch, Watch, WatchTime, WebPushTo } from "./notify.ts";
export { MAX_PLACES, MAX_READ, WATCH_KIND, WATCH_SECONDS, WATCH_SPREAD, bellOf, commentsBellOf, joinedMarks, newestOf, openWatch, placeOf, readMark, readWatch, signDeletion, signWatch, wouldBeSeen } from "./notify.ts";
export type { CopiesRead, FoundCopy, FoundWord, WordsRead } from "./copy.ts";
export { COPY_LIFETIME, MAX_COPY_BYTES, openCopy, packCopies, readCopies, readWords, sealCopy } from "./copy.ts";
