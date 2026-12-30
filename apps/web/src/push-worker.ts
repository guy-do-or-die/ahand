/**
 * The site's own push worker (public/push/site/sw.js) and its scope, apart from /sw.js: the page
 * registers it to be told by Web Push (notify.ts), and "don't keep the site" leaves it (keep.ts).
 */
export const PUSH_WORKER = "/push/site/sw.js";
export const PUSH_SCOPE = "/push/site/";
