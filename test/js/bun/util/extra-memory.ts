/** The native memory that the GC is told of while `create` runs, and what it counts for the result after a collection. */
export function extraMemoryOf(create: () => unknown) {
  const total = () => process.memoryUsage().external;
  Bun.gc(true);
  let after = total();
  const rounds = Array.from({ length: 5 }, () => {
    const before = after;
    const result = create();
    const allocated = total() - before;
    Bun.gc(true);
    after = total();
    return { result, allocated, kept: after - before };
  });
  // The total is of the whole heap, so other memory comes or goes in some rounds.
  const median = (key: "allocated" | "kept") => rounds.map(it => it[key]).sort((a, b) => a - b)[2];
  return { allocated: median("allocated"), kept: median("kept") };
}
