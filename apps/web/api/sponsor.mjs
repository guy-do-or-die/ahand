// The Vercel Function of the public test deployment: the sponsor server, which pays the gas of raising a Hand
// with no reward and of thanking for one (docs/sponsor.md). Written by `bun apps/web/deploy.ts write`;
// ../sponsor/ is made by the build command (apps/web/deploy.ts buildSponsor) before Vercel traces this file.
export { default } from "../sponsor/handler.mjs";
