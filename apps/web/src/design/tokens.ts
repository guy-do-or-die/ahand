/**
 * The TypeScript mirror of tokens.css, for the rare interface that needs a literal colour (a
 * `theme-color` meta tag, a rendered image). Keep in step with tokens.css: these two files are
 * the only places where a raw colour may appear.
 */
export const INK_HEX = "#101014";
export const PAPER_HEX = "#fafaf7";
export const CARD_HEX = "#ffffff";
export const SURFACE_DARK_HEX = "#17171c";
export const AMBER_HEX = "#f5b841";

/**
 * Other makers' own colours, for their logos on the first screen of logging in (wallet/LoginWays.tsx)
 * and nowhere else: a logo is drawn as its maker draws it, while the app's own surfaces stay in its tokens.
 */
export const BRAND_HEX = {
  googleRed: "#EA4335",
  googleBlue: "#4285F4",
  googleYellow: "#FBBC05",
  googleGreen: "#34A853",
  walletConnect: "#3B99FC",
  farcaster: "#8A63D2",
  discord: "#5865F2",
} as const;
