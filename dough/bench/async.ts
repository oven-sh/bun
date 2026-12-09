async function leaf(x: i32): Promise<i32> {
  await null;
  return x & 7;
}

async function worker(id: i32): Promise<i32> {
  let sum: i32 = 0;
  for (let i = 0; i < 2000; i++) sum = (sum + (await leaf(id + i))) | 0;
  return sum;
}

async function main(): Promise<void> {
  let best = Infinity, check = 0;
  for (let r = 0; r < 8; r++) {
    const start = performance.now();
    const all: Promise<i32>[] = [];
    for (let id = 0; id < 500; id++) all.push(worker(id));
    check = 0;
    for (const p of all) check += await p;
    best = Math.min(best, performance.now() - start);
  }
  console.log(best.toFixed(1), check);
}
main();
