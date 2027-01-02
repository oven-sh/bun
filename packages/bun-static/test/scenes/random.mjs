/** Returns a function that gives a number below its argument. */
export function numbersFrom(seed) {
  let state = Math.imul(seed + 1, 0x9e3779b1);
  return n => ((state = (Math.imul(state, 1103515245) + 12345) | 0) >>> 12) % n;
}
/** A timeout of a millisecond is due afterwards. */
export function spin() {
  for (const end = performance.now() + 1.3; performance.now() < end;);
}
