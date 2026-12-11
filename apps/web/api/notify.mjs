// The Vercel Function of the public test deployment: the notify server, which tells a person in a Farcaster
// client of an answer, a reply or a thanks (docs/notify.md). Written by `bun apps/web/deploy.ts write`;
// ../notify/ is made by the build command (apps/web/deploy.ts buildNotify) before Vercel traces this file.
export { default } from "../notify/handler.mjs";
