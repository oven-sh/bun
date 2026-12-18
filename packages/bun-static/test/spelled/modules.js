import crypto from "node:crypto";
import channels from "node:diagnostics_channel";
import fs from "node:fs";
import { isBuiltin } from "node:module";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { below, pick, report, text } from "../hosts/random.js";

const isWild = process.argv[3] === "wild";
const outcome = start =>
  new Promise(done => start((...all) => done([all.length, all[0]?.code ?? all[0], all[1]?.length ?? typeof all[1]])));
const file = `${os.tmpdir()}/spelled-${process.pid}`;
for (const start of [
  done => fs.readFile(file, done),
  done => fs.writeFile(file, "ff", "hex", done),
  done => fs.appendFile(file, "abc", done),
  done => fs.readFile(file, "latin1", done),
  done => fs.stat(file, done),
  done => fs.access(file, done),
  done => fs.chmod(file, 0o600, done),
  done => fs.rename(file, file, done),
  done => fs.readlink(file, done),
  done => fs.unlink(file, done),
  done => fs.mkdir(file, done),
  done => fs.readdir(file, { withFileTypes: true }, done),
  done => fs.rmdir(file, done),
  done => zlib.gzip("abc", done),
  done => zlib.inflate(zlib.deflateSync("abc"), {}, done),
  done => crypto.randomBytes(3, done),
])
  console.log(JSON.stringify(await outcome(start)));

for (let i = 0; i < 150; i++) {
  const s = text(pick(3, 99, 30000), "ab", "c", "é", `${i}`);
  const options = pick(
    undefined,
    { level: below(10) },
    { memLevel: 1 + below(9), strategy: below(5) },
    { windowBits: 9 + below(7), chunkSize: 64 + below(999) },
    isWild ? pick({ level: 10 }, { maxOutputLength: 9 }) : {},
  );
  const damaged = bytes =>
    isWild
      ? pick(bytes, bytes.subarray(0, -3), Buffer.concat([bytes, bytes]), Buffer.concat([bytes, Buffer.of(0, 1)]))
      : bytes;
  const both = (pack, unpack) =>
    report(`${pack.name} ${s.length} ${JSON.stringify(options)}`, () => [
      zlib.crc32(pack(s, options), i),
      zlib.crc32(unpack(damaged(pack(s, options)), options)),
    ]);
  both(zlib.deflateSync, pick(zlib.inflateSync, zlib.unzipSync));
  both(zlib.gzipSync, pick(zlib.gunzipSync, zlib.unzipSync));
  both(zlib.deflateRawSync, zlib.inflateRawSync);
  if (s.length < 999) both(zlib.brotliCompressSync, zlib.brotliDecompressSync);

  const name = isWild
    ? pick("sha3-256", "ripemd160", "nothing", "md5")
    : pick("SHA256", "sha-1", "MD5", "sha512", "SHA-384");
  report(`hash ${name}`, () => [
    crypto.createHash(name).update(s).digest("hex"),
    crypto.hash(name, s),
    crypto.hash(name, Buffer.from(s), pick("buffer", "base64url")),
    crypto.createHmac(name, "k").update(s).digest(),
  ]);
  report("stretch", () =>
    crypto.pbkdf2Sync(s, "salt", 1 + below(3), below(70) + 1, isWild ? name : "sha1").toString("hex"),
  );
  const filled = crypto.randomFillSync(Buffer.alloc(20), 2, 16);
  report("random", () => [
    crypto.randomInt(i, i + 1),
    crypto.randomInt(9) < 9,
    filled[1] + filled[18],
    filled.some(Boolean),
    crypto.pseudoRandomBytes(i).length,
  ]);

  const [a, b] = [0, 1].map(() => text(6, "a", ".", "/", "\\", "c:", "b"));
  const { win32 } = path;
  report(`windows ${a} ${b}`, () => [
    win32.isAbsolute(a),
    win32.parse(a),
    win32.basename(a),
    win32.basename(a, b),
    win32.dirname(a),
    win32.extname(a),
    win32.normalize(a),
    win32.join(a, b),
  ]);
  report(`paths ${a} ${b}`, () => [
    path.format(path.parse(a)),
    path.format({ root: a, name: b, ext: pick("a", ".a", undefined) }),
    path.basename(isWild ? a : `${a}b`, isWild ? b : pick("b", "ab", "aab")),
  ]);
}
report("facts", () => [
  process.geteuid(),
  process.getgroups(),
  process.umask(),
  process.execArgv,
  process.cpuUsage(process.cpuUsage()).user < 1e6,
  os.cpus().length,
  os.availableParallelism(),
  navigator.hardwareConcurrency,
  os.totalmem(),
  console.assert(1),
]);
report("modules", () => ["fs", "node:fs", "fs path", "nothing", "", "bun"].map(name => isBuiltin(name)));
const channel = channels.channel("a");
report("channels", () => [
  channel.hasSubscribers,
  channel.publish(1),
  channel === channels.channel("a"),
  channels.tracingChannel("b").traceSync(x => x + 1, {}, null, 1),
]);
