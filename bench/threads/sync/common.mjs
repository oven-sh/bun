const memoryAtStart = process.resourceUsage().maxRSS;

export const row = process.argv[2];
export const tasks = Number(process.argv[3]) | 0;
export const turns = Number(process.argv[4]) | 0;

export function next(x) {
  x ^= x << 13;
  x ^= x >>> 17;
  return x ^ (x << 5);
}

export function work(x, steps) {
  for (let i = 0; i < steps; i++) x = next(x);
  return x;
}

export const seed = task => Math.imul(task + 1, 0x3779b1) | 1;

/** Prints the nanoseconds for all tasks, a number that the Go program has to print too, and the peak and first RSS. */
export function measure(count, body, check, afterwards = () => 0) {
  const start = performance.now();
  const threads = [];
  for (let task = 0; task < count; task++) threads.push(new Thread(body, task));
  let sum = 0;
  for (const thread of threads) sum += thread.join();
  sum += afterwards();
  const time = Math.round((performance.now() - start) * 1e6);
  const memory = process.resourceUsage().maxRSS;
  console.log(time, check(sum), memory, memoryAtStart);
}
