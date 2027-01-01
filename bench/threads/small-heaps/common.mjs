export const threads = Number(process.argv[2] ?? 4);
export const mix = (hash, value) => (Math.imul(hash, 31) + value) | 0;

export class Random {
  constructor(seed) {
    this.state = (Math.imul(seed, 7919) + 1) | 0;
  }
  below(limit) {
    this.state = (Math.imul(this.state, 1664525) + 1013904223) | 0;
    return (this.state >>> 8) % limit;
  }
}

export function hashOf(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = mix(hash, text.charCodeAt(i));
  return hash;
}

/** Prints the sum of `job(i)` for every i below `count`. */
export function run(count, job) {
  const next = { value: 0 };
  const work = () => {
    let sum = 0;
    for (let i; (i = Atomics.add(next, "value", 1)) < count;) sum = (sum + job(i)) | 0;
    return sum;
  };
  const started = Array.from({ length: threads }, () => new Thread(work));
  console.log(started.reduce((sum, thread) => (sum + thread.join()) | 0, 0));
}
