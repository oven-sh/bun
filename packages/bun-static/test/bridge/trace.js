// Only the engine runs text that is not known until now and mentions bun:jsc.
const keep = new Function(`/* bun:jsc */
  const Kept = class Kept${process.pid} {};
  return o => void (Kept.o = o);
`)();

/** Collects both heaps, once, by sending something heavy that stays. Bun.gc only does that with the system library. */
export const trace = () => keep(new ArrayBuffer(128 << 20));
