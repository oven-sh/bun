// Compresses, encrypts and hashes files with streams and subprocesses.
import fs from "node:fs";
import fsp from "node:fs/promises";
import zlib from "node:zlib";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { execFile, spawn, execSync } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import { text } from "node:stream/consumers";
import { $ } from "bun";
import { eq, par, range, rounds } from "./lib/shared.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "files-"));
const key = crypto.createSecretKey(crypto.randomBytes(32));
const want = new Map<string, string>();
for (const i of range(12)) {
  const s =
    range(200 + i * 300)
      .map(n => `${i},${n},${crypto.randomUUID()}`)
      .join("\n") + "\n";
  fs.writeFileSync(`${dir}/${i}.csv`, s);
  want.set(`${i}.csv`, crypto.hash("sha256", s));
}
const codecs: any[] = [
  [zlib.createGzip, zlib.createGunzip],
  [
    () => zlib.createBrotliCompress({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 2 } }),
    zlib.createBrotliDecompress,
  ],
  [zlib.createZstdCompress, zlib.createZstdDecompress],
];
try {
  for await (const r of rounds()) {
    const files = await Array.fromAsync(new Bun.Glob("*.csv").scan(dir));
    const next = { i: 0, lines: 0 };
    const log = await fsp.open(dir + "/log", "a");
    await log.truncate(0);
    await par(4, async () => {
      for (let i; (i = Atomics.add(next, "i", 1)) < files.length;) {
        const f = path.join(dir, files[i]),
          w = want.get(files[i]),
          iv = crypto.randomBytes(16),
          h = crypto.createHash("sha256"),
          [c, d] = codecs[i % 3];
        await pipeline(
          fs.createReadStream(f),
          new Transform({
            transform(b, _, cb) {
              h.update(b);
              cb(null, b);
            },
          }),
          c(),
          crypto.createCipheriv("aes-256-ctr", key, iv),
          fs.createWriteStream(f + ".enc"),
        );
        eq(h.digest("hex"), w);
        const child = spawn("sha256sum");
        const out = text(child.stdout),
          closed = once(child, "close");
        await pipeline(
          fs.createReadStream(f + ".enc"),
          crypto.createDecipheriv("aes-256-ctr", key, iv),
          d(),
          child.stdin,
        );
        eq((await out).slice(0, 64), w);
        eq((await closed)[0], 0);
        eq((await promisify(execFile)("sha256sum", [f])).stdout.slice(0, 64), w);
        eq(
          execSync("sha256sum < " + f)
            .toString()
            .slice(0, 64),
          w,
        );
        eq((await $`cat ${f} | gzip | gunzip | sha256sum`.text()).slice(0, 64), w);
        const p = Bun.spawn(["gunzip"], { stdin: Bun.file(f).stream().pipeThrough(new CompressionStream("gzip")) });
        eq(Buffer.from(await crypto.subtle.digest("SHA-256", await new Response(p.stdout).bytes())).toString("hex"), w);
        eq(await p.exited, 0);
        let n = 0;
        for await (const l of readline.createInterface({ input: fs.createReadStream(f) })) n++;
        Atomics.add(next, "lines", n);
        await log.appendFile(files[i] + "\n");
        await fsp.rm(f + ".enc");
      }
    });
    await log.close();
    eq(next.lines, 2400 + 66 * 300);
    eq(
      fs
        .readFileSync(dir + "/log", "utf8")
        .trim()
        .split("\n")
        .sort()
        .join(),
      files.sort().join(),
    );
  }
} finally {
  fs.rmSync(dir, { recursive: true });
}
