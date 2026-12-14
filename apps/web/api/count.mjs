// The Vercel Function of the public test deployment: the count server, which adds one to a counter of the
// day for a screen, a step, an error or a speed (docs/count.md). Written by `bun apps/web/deploy.ts write`;
// ../count/ is made by the build command (apps/web/deploy.ts buildCount) before Vercel traces this file.
export { default } from "../count/handler.mjs";
