import { config } from "./config";

/**
 * The origin this page reads links against. A page opened from disk has none of its own (the
 * browser calls it "null"): there the copy stands in for the site it was built from, so a link
 * made for that site opens as one of its own.
 */
export function originHere(): string {
  const origin = window.location.origin;
  return /^https?:\/\//.test(origin) ? origin : new URL(config.site).origin;
}
