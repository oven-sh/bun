// Prints by how many MiB the process grows in 100 transfers of 1 MiB.
const MiB = 1024 * 1024;
const payload = Buffer.alloc(MiB, "A").toString();
const quarter = payload.slice(0, MiB / 4);
const key = "s3-leak-fixture";

const transfer = {
  async "s3().stream()"() {
    const reader = Bun.s3.file(key).stream().getReader();
    while (!(await reader.read()).done);
  },
  async "s3().text()"() {
    await Bun.s3.file(key).text();
  },
  async "s3().writer().write()"() {
    const writer = Bun.s3.file(key).writer();
    for (let i = 0; i < 4; i++) writer.write(quarter);
    await writer.end();
  },
  async "s3().write()"() {
    await Bun.s3.file(key).write(payload);
  },
  async "Bun.write"() {
    await Bun.write(`s3://${key}`, payload);
  },
}[process.argv[2]];

async function rssAfter(transfers) {
  for (let i = 0; i < transfers; i++) await transfer();
  Bun.gc(true);
  return process.memoryUsage.rss();
}

await Bun.s3.file(key).write(payload);
const baseline = await rssAfter(20);
console.log(Math.round(((await rssAfter(100)) - baseline) / MiB));
