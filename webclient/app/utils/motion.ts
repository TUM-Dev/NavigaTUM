/**
 * The scroll behaviour for programmatic scrolling: smooth, unless the user asked their system
 * for reduced motion, in which case the jump is instant. Read on every call, not cached, so it
 * follows a setting changed mid-session and never touches `window` during SSR.
 */
export function preferredScrollBehavior(): ScrollBehavior {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}
