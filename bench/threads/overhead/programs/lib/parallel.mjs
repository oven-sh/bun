export function parallelFor(count, body) {
  const next = { i: 0 };
  const workers = Array.from(
    { length: 3 },
    () =>
      new Thread(() => {
        for (;;) {
          const i = Atomics.add(next, "i", 1);
          if (i >= count) return;
          body(i);
        }
      }),
  );
  workers.forEach(t => t.join());
}
