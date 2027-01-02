// As keeping-job.mjs, but only an async function has the data, and another promise leads to that in each turn.
const turn = () => new Promise(resolve => setImmediate(resolve));
async function main() {
  const [blocks, cache] = [[], []];
  while ((await turn(), cache.length < 130)) {
    if (blocks.length < 50) {
      const made = { bytes: new Uint8Array(1 << 20).fill(1), self: null };
      blocks.push({ made: (made.self = made) });
    }
    const rows = [];
    for (let n = 0; n < 2e4; n++) rows.push({ id: n, name: "row number " + n, tags: [n, n + 1], rows });
    cache.push(rows);
  }
  let sum = 0;
  for (const block of blocks) ((sum += block.made.self.bytes[9]), (block.made = null));
  console.log(sum);
  for (const end = Date.now() + 1e6; Date.now() < end; await turn()) {
    for (const due = Date.now() + 5; Date.now() < due;);
    const { id, name, tags } = cache[sum % 130][0].rows[9];
    sum += id + name.length + tags[1];
  }
  console.log(sum);
}
main();
