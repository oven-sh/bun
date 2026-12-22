// A program that runs for a while: web streams that are piped, teed and cancelled.
const numbers = (n: number) =>
  new ReadableStream<number>(
    {
      start(c) {
        for (let i = 0; i < n; i++) c.enqueue(i);
        c.close();
      },
    },
    { highWaterMark: 10 },
  );
const map = <A, B>(f: (a: A) => B) => new TransformStream<A, B>({ transform: (a, c) => c.enqueue(f(a)) });
const batch = <T>(n: number) => {
  let list: T[] = [];
  return new TransformStream<T, T[]>({
    transform(x, c) {
      list.push(x);
      if (list.length === n) {
        c.enqueue(list);
        list = [];
      }
    },
    flush(c) {
      if (list.length) c.enqueue(list);
    },
  });
};
let sum = 0,
  batches = 0;
for await (const list of numbers(10000)
  .pipeThrough(map((n: number) => n * 2))
  .pipeThrough(batch<number>(7))) {
  batches++;
  sum += list.reduce((a, b) => a + b, 0);
}
console.log(sum, batches);
const [a, b] = numbers(2000).tee();
const [x, y] = await Promise.all(
  [a, b].map(async s => {
    let t = 0;
    const r = s.getReader();
    for (;;) {
      const { done, value } = await r.read();
      if (done) return t;
      t += value;
    }
  }),
);
console.log(x === y, x);
let written = 0,
  closed = false;
await numbers(3000).pipeTo(
  new WritableStream(
    {
      async write(n) {
        if (n % 500 === 0) await null;
        written += n;
      },
      close() {
        closed = true;
      },
    },
    { highWaterMark: 4 },
  ),
);
console.log(written, closed);
const failing = new ReadableStream({
  pull(c) {
    c.error(new RangeError("source failed"));
  },
});
await failing
  .pipeTo(
    new WritableStream({
      abort(e) {
        console.log("aborted", e.message);
      },
    }),
  )
  .catch(e => console.log(e.name));
let cancelled = "";
for await (const n of new ReadableStream<number>({
  pull(c) {
    c.enqueue(1);
  },
  cancel(r) {
    cancelled = "cancelled";
  },
}))
  if ((sum += n) % 7 === 0) break;
console.log(
  cancelled,
  await new Response(numbers(5).pipeThrough(map(n => new TextEncoder().encode(String(n))))).text(),
  await Array.fromAsync((ReadableStream as any).from(["p", "q"])).then(l => l.join()),
);
