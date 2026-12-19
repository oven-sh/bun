// Misuse of what has native code behind it: any method with any arguments, from inside its own callbacks, and with buffers that go away.
// Only surviving is compared.
import { HTTPParser } from "node:_http_common";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import tls from "node:tls";
import zlib from "node:zlib";
import {
  bytes,
  chance,
  damage,
  int,
  log,
  main,
  nothing,
  pick,
  settings,
  sleep,
  steps,
  text,
  times,
  turn,
} from "./kit.js";
import { listen, secured } from "./wire.js";

settings.logsErrors = false;
const port = await listen(socket => socket.pipe(socket), "PORT");
const securePort = await secured(port);
fs.writeFileSync("file", Buffer.alloc(1e5, "abc"));
const fd = fs.openSync("file", "r+");
const REQUEST = "POST /a HTTP/1.1\r\nA: b\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n0\r\nT: 1\r\n\r\n";
let [buffers, budget, act] = [[], 0];
function attempt(f) {
  try {
    f()?.catch?.(nothing);
  } catch {}
}
function buffer(
  content = pick(
    () => bytes(),
    () => zlib.gzipSync(bytes()),
    () => Buffer.from(REQUEST + REQUEST),
    () => damage(Buffer.from(REQUEST)),
  )(),
) {
  const whole = new ArrayBuffer(content.length + 8, chance(0.1) ? { maxByteLength: 2 ** 21 } : undefined);
  const b = Buffer.from(whole, 8);
  (b.set(content), buffers.push(whole));
  if (chance(0.05)) Object.defineProperty(b, pick("length", "byteLength", "byteOffset"), { value: pick(1e6, -1, 0) });
  return chance(0.9) ? b : pick(whole, new DataView(whole), new Float64Array(whole, 0, 1));
}
function disturb(whole = pick(...buffers.slice(-3))) {
  if (budget-- > 0)
    attempt(
      pick(
        act,
        act,
        () => (whole.resizable ? whole.resize(pick(0, 9, 2 ** 21)) : whole.transfer(pick(0, 1))),
        () => Bun.gc(true),
      ),
    );
}
const tricky = x => (chance(0.1) ? { [Symbol.toPrimitive]: () => (disturb(), x) } : x);
const small = () => tricky(pick(0, 0, 0, 1, 2, 4, 9, 16, 64, 300, 70000, -1, NaN, 1.5));
const number = () =>
  chance(0.85) ? small() : tricky(pick(2 ** 31 - 1, 2 ** 31, 2 ** 32 - 1, 2 ** 32 + 1, -(2 ** 31), 2 ** 53, Infinity));
const callback = () => (disturb(), pick(undefined, undefined, 0, 1, 2));
const any = () =>
  pick(
    buffer,
    buffer,
    small,
    () => tricky(text()),
    () => callback,
    () => pick(undefined, null, true, {}, [], "hex"),
    () => list(buffer),
  )();
function lazy(o) {
  for (const [key, value] of Object.entries(o))
    if (chance(0.3)) Object.defineProperty(o, key, { get: () => (disturb(), value) });
  return o;
}
const list = make => lazy(times(int(4), () => make()));
function anyMethod(o) {
  const names = [];
  for (let p = o; p && p !== Object.prototype; p = Object.getPrototypeOf(p))
    names.push(...Object.getOwnPropertyNames(p));
  return o[pick(...names.filter(name => !/^(constructor|on[A-Z].*|wrap|consume)$/.test(name)).sort())](
    ...times(int(4), any),
  );
}
const some =
  (...actions) =>
  () =>
    pick(...actions)();
const SUBJECTS = {
  codec(ends) {
    const stream = new zlib[
      pick("Gzip", "Gunzip", "Unzip", "InflateRaw", "DeflateRaw", "BrotliDecompress", "ZstdCompress", "ZstdDecompress")
    ](lazy({ chunkSize: 64, dictionary: chance(0.2) ? buffer() : undefined }));
    const handle = stream.on("error", callback).on("data", callback)._handle;
    ends.push(() => stream.destroy());
    return some(
      () => stream.write(buffer(), callback),
      () => stream.params(int(9), int(4), callback),
      () => stream[pick("flush", "reset", "close", "end")](callback),
      () => stream._processChunk(buffer(), int(5)),
      () =>
        handle[pick("write", "writeSync")](
          int(7),
          pick(null, buffer()),
          number(),
          number(),
          buffer(),
          number(),
          number(),
        ),
      () => anyMethod(handle),
    );
  },
  parser(ends) {
    const parser = new HTTPParser();
    parser.initialize(pick(1, 1, 1, 2), {}, pick(0, 0, 20));
    for (let k = 0; k < 6; k++) parser[k] = callback;
    ends.push(() => parser.close());
    return some(
      () => parser.execute(buffer()),
      () => parser.execute(buffer(Buffer.from(REQUEST))),
      () => parser.initialize(number(), {}, number(), number()),
      () => anyMethod(parser),
    );
  },
  hash() {
    const name = pick("sha256", "md5", "sha512", "shake128", "sha3-256");
    const hash = pick(
      () => crypto.createHash(name, chance(0.2) ? { outputLength: small() } : undefined),
      () => crypto.createHmac(name, buffer()),
      () => new Bun.CryptoHasher(name),
    )();
    return some(
      () => hash.update(buffer(), tricky("utf8")),
      () => hash.digest(any()),
      () => hash.copy().update(any()).digest(),
    );
  },
  files: () =>
    some(
      () => fs[pick("read", "readSync", "write", "writeSync")](fd, buffer(), number(), number(), small(), callback),
      () =>
        fs[pick("read", "readSync", "write", "writeSync")](
          fd,
          buffer(),
          lazy({ offset: number(), length: number(), position: 0 }),
          callback,
        ),
      () => fs[pick("readv", "readvSync", "writev", "writevSync")](fd, list(buffer), 0, callback),
      () => fs[pick("writeFile", "writeFileSync")]("other", buffer(), lazy({ flag: "w", mode: 0o666 }), callback),
      () =>
        fs[pick("stat", "statSync", "readlink", "realpath")](
          buffer(),
          lazy({ bigint: true, encoding: "buffer" }),
          callback,
        ),
      () => Bun.write("other", pick(buffer, () => list(buffer))()),
      () => Bun.file("file").slice(number(), number()).bytes(),
    ),
  functions: () =>
    some(
      () => crypto[pick("randomFill", "randomFillSync")](buffer(), number(), number(), callback),
      () => crypto[pick("pbkdf2", "pbkdf2Sync")](buffer(), buffer(), 1, small(), "sha1", callback),
      () => crypto[pick("hkdf", "hkdfSync")]("sha1", buffer(), buffer(), buffer(), small(), callback),
      () =>
        crypto[pick("timingSafeEqual", "getRandomValues", "createPublicKey", "createPrivateKey", "createSecretKey")](
          any(),
          any(),
        ),
      () => crypto.subtle.digest(lazy({ name: "SHA-256" }), buffer()),
      () =>
        zlib[pick("gzip", "gunzip", "gzipSync", "inflateSync", "zstdCompressSync")](
          buffer(),
          lazy({ level: small(), maxOutputLength: number() }),
          callback,
        ),
      () =>
        Bun[pick("gzipSync", "gunzipSync", "deflateSync", "zstdCompress", "zstdDecompressSync")](
          buffer(),
          lazy({ level: small() }),
        ),
      () =>
        pick(
          zlib.crc32,
          Bun.hash,
          Bun.hash.crc32,
          Bun.hash.xxHash64,
          Bun.indexOfLine,
          Bun.concatArrayBuffers,
          Bun.JSONL.parseChunk,
          Bun.YAML.parse,
          Bun.TOML.parse,
        )(any(), number(), number()),
      () =>
        pick(
          Bun.stringWidth,
          Bun.stripANSI,
          Bun.wrapAnsi,
          Bun.sliceAnsi,
          Bun.semver.order,
          Bun.which,
        )(tricky(text(int(99))), number(), any()),
      () => new Blob(list(buffer), lazy({ type: "a" })).slice(number(), number()).text(),
      () => new Response(buffer(), lazy({ status: 200 })).bytes(),
      () => tls.createSecureContext(lazy({ [pick("ca", "cert", "key", "pfx", "ciphers", "crl")]: any() })),
      () =>
        spawnSync(
          "true",
          list(any),
          lazy({ input: buffer(), env: lazy({ PATH: process.env.PATH, A: any() }), argv0: text(3) }),
        ),
    ),
  async socket(ends) {
    const socket = chance(0.3)
      ? net.connect(port, "127.0.0.1")
      : tls.connect({
          port: securePort,
          host: "127.0.0.1",
          rejectUnauthorized: false,
          ALPNProtocols: chance(0.1) ? buffer() : undefined,
          session: chance(0.1) ? buffer() : undefined,
        });
    ends.push(() => socket.destroy());
    for (const name of ["error", "data", "connect", "secureConnect", "session", "keylog"]) socket.on(name, callback);
    if (chance(0.7)) await sleep(10);
    return some(
      () => socket.write(buffer(), callback),
      () => socket.write(buffer(Buffer.alloc(2e6))),
      () => socket.exportKeyingMaterial(small(), text(3), buffer()),
      () => anyMethod(socket._handle),
      () => anyMethod(socket._handle),
    );
  },
};
main(async () => {
  const [name, ends] = [pick(...Object.keys(SUBJECTS)), []];
  log(">" + name);
  [buffers, budget, act] = [[], 30, nothing];
  // Bun has nothing to add.
  if (process.execPath === process.env.PLAIN_BUN) return void [...steps(12)];
  act = await Promise.try(SUBJECTS[name], ends).catch(() => nothing);
  for (const _ of steps(12)) (attempt(act), chance(0.3) && disturb(), chance(0.3) && (await turn()));
  budget = 0;
  ends.forEach(attempt);
  await turn();
});
