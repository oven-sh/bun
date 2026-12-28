// Only dormant cells hold the buffers. So a collection, even one that moves cells, is followed by another that looks whether they are alive.
const holder = n => ({ n, bytes: n % 200 ? null : new Uint8Array(1 << 18).fill(n / 200) });
let holders;
for (let job = 0; job < 200; job++) {
  if (job % 50 === 0) holders = Array.from({ length: +process.argv[2] }, (_, n) => holder(n));
  await new Promise(done => setImmediate(done));
  if (job % 50 === 49) console.log(holders.reduce((sum, { n, bytes }) => sum + n + (bytes?.at(-1) ?? 0), 0));
}
