// A program that runs for a while: asynchronous generators, semaphores and memoized promises.
async function* source(n: number) {
  for (let i = 0; i < n; i++) {
    if (i % 100 === 0) await null;
    yield i;
  }
}
async function* map<A, B>(it: AsyncIterable<A>, f: (a: A) => B | Promise<B>) {
  for await (const a of it) yield await f(a);
}
async function* filter<A>(it: AsyncIterable<A>, f: (a: A) => boolean) {
  for await (const a of it) if (f(a)) yield a;
}
async function* chunk<A>(it: AsyncIterable<A>, n: number) {
  let list: A[] = [];
  for await (const a of it)
    if (list.push(a) === n) {
      yield list;
      list = [];
    }
  if (list.length) yield list;
}
let sum = 0,
  chunks = 0;
for await (const list of chunk(
  filter(
    map(source(20000), async n => n * 3),
    n => n % 2 === 0,
  ),
  11,
)) {
  chunks++;
  sum += list.length * list[0];
}
console.log(sum, chunks);
class Semaphore {
  #waiting: (() => void)[] = [];
  constructor(private free: number) {}
  async run<T>(work: () => Promise<T>) {
    if (this.free === 0) await new Promise<void>(r => this.#waiting.push(r));
    else this.free--;
    try {
      return await work();
    } finally {
      const next = this.#waiting.shift();
      if (next) next();
      else this.free++;
    }
  }
}
const sem = new Semaphore(4);
let running = 0,
  most = 0;
const results = await Promise.allSettled(
  Array.from({ length: 3000 }, (_, i) =>
    sem.run(async () => {
      most = Math.max(most, ++running);
      try {
        for (let k = 0; k < i % 5; k++) await null;
        if (i % 97 === 0) throw new RangeError("n" + i);
        return i;
      } finally {
        running--;
      }
    }),
  ),
);
console.log(
  most,
  running,
  results.filter(r => r.status === "rejected").length,
  results.reduce((s, r) => s + (r.status === "fulfilled" ? r.value : 0), 0),
);
const memo = new Map<number, Promise<bigint>>();
const fib = (n: number): Promise<bigint> =>
  memo.get(n) ??
  (memo.set(n, n < 2 ? Promise.resolve(BigInt(n)) : Promise.all([fib(n - 1), fib(n - 2)]).then(([a, b]) => a + b)),
  memo.get(n)!);
console.log(String(await fib(500)).slice(0, 20), memo.size);
