/**
 * Whether this build autofills from passwordjar. Set when building:
 * `PASSWORDJAR=true npm run build:chrome`.
 */
export const PASSWORDJAR_ENABLED = process.env.PASSWORDJAR === "true";
