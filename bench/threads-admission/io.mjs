import fs from "fs"; const [kind, n, c] = process.argv.slice(2).map(x => isNaN(x) ? x : +x);
const f = "/etc/hostname", many = (n, f) => Array.from({ length: n }, (_, i) => f(i)), s = { n: 0 };
const job = { file: () => Bun.file(f).text(), fs: () => fs.promises.readFile(f), hash: async () => Bun.hash(await Bun.file("./2m").bytes()), async handle() { const h = await fs.promises.open(f); await h.readFile(); await h.close(); },
 async loop() { for (let i = 0; i < 50; i++) await fs.promises.stat(f); }, fifo() { Atomics.add(s, "n", 1); return Bun.file(fd()).text(); } }[kind];
const fd = () => fs.openSync("./fifo", fs.constants.O_RDWR | fs.constants.O_NONBLOCK), t = performance.now();
if (kind === "fifo") { many(n, () => new Thread(job)); while (Atomics.load(s, "n") < n) await Bun.sleep(1); }
else if (c) await Promise.all(many(c, async () => { for (let i = 0; i < n / c; i++) await new Thread(job).asyncJoin(); }));
else await Promise.all(many(n, () => new Thread(job).asyncJoin()));
console.log((performance.now() - t | 0) + "ms", (process.resourceUsage().maxRSS >> 10) + "MB"); process.exit();
