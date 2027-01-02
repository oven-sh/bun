// Images, signatures, terminals, lookups, and the state and events of the process.
import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import util from "node:util";
import zlib from "node:zlib";
import keys from "../../system/peers/network.json";
import {
  call,
  chance,
  cut,
  damage,
  data,
  hide,
  int,
  junk,
  log,
  main,
  odd,
  one,
  pick,
  rarely,
  sleep,
  some,
  steps,
  text,
  times,
  turn,
  view,
  wait,
} from "./kit.js";

function png(width, height) {
  const word = n => Buffer.from([n >>> 24, n >> 16, n >> 8, n]);
  const chunk = (name, b, all = Buffer.concat([Buffer.from(name), b])) => [word(b.length), all, word(zlib.crc32(all))];
  const rows = Buffer.from(times(height, () => [0, ...times(4 * width, () => int(256))]).flat());
  const head = Buffer.concat([word(width), word(height), Buffer.from([8, 6, 0, 0, 0])]);
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    ...chunk("IHDR", head),
    ...chunk("IDAT", zlib.deflateSync(rows)),
    ...chunk("IEND", Buffer.alloc(0)),
  ]);
}
const number = most => rarely(1 + int(most), 0, -1, 0.5, 2.5, 1e-7, 300);
const flag = () => odd(chance(0.5), 0, 1, null);
const home = process.cwd();
hide(home, "<cwd>");
(fs.mkdirSync("d/é", { recursive: true }), fs.symlinkSync("d/é", "l"));
process
  .removeAllListeners("warning")
  .on("warning", w => w.name === "DeprecationWarning" || log("warning", w.name, w.message, w.code, w.detail));
const SUBJECTS = {
  async image() {
    let input = png(1 + int(9), 1 + int(9));
    if (chance(0.5)) input = await new Bun.Image(input)[pick("jpeg", "webp")]().buffer();
    const image = call("Image", (...args) => new Bun.Image(...args), view(chance(0.15) ? damage(input) : input), {
      ...some({ autoOrient: flag() }),
      maxPixels: rarely(1e6, number(50)),
    });
    const use = (name, ...args) => call(name, (...args) => image[name](...args) === image, ...args);
    return {
      resize: () =>
        use(
          "resize",
          number(20),
          pick(undefined, null, number(20)),
          some({ fit: pick("fill", "inside"), filter: pick("box", "nearest", "mitchell"), withoutEnlargement: flag() }),
        ),
      turn: () => use(pick("rotate", "flip", "flop"), 90 * (int(11) - 5)),
      modulate: () => use("modulate", some({ brightness: number(2), saturation: number(2) })),
      format: () =>
        use(
          pick("jpeg", "png", "webp"),
          some(
            {
              quality: number(100),
              lossless: flag(),
              compressionLevel: number(9),
              palette: flag(),
              colors: number(99),
              dither: flag(),
              progressive: flag(),
              maxBytes: number(2000),
            },
            0.25,
          ),
        ),
      result: (name = pick("bytes", "buffer", "metadata", "dataurl")) =>
        wait(name, async () => [await image[name](), image.width, image.height]),
    };
  },
  signatures() {
    const seed = Buffer.from(times(32, () => int(256)));
    const edwards = {
      key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]),
      format: "der",
      type: "pkcs8",
    };
    const given = pick(edwards, keys.key, Buffer.from(keys.key));
    const [secret, name] = [
      crypto.createPrivateKey(given),
      () => rarely(given === edwards ? null : "sha256", null, "RSA-SHA512", "sha384", "sha1"),
    ];
    const shown = crypto.createPublicKey(secret);
    const form = key => rarely(key, { key }, { key, dsaEncoding: "ieee-p1363" }, given, keys.leaf);
    return {
      sign: (content = data(), how = int(9)) =>
        call(
          "sign",
          (a, b, first, second) => {
            const signature =
              how & 1 && a ? crypto.createSign(a).update(content).sign(first) : crypto.sign(a, content, first);
            if (how === 2) signature[9] ^= 1;
            return [
              given === edwards && signature,
              crypto.verify(
                b,
                how === 3 ? "other" : content,
                second,
                how === 4 ? Buffer.concat([signature, seed]) : how === 5 ? signature.subarray(1) : signature,
              ),
            ];
          },
          name(),
          name(),
          form(secret),
          form(shown),
        ),
      facts: () =>
        call("facts", key => [key.type, key.asymmetricKeyType, key.asymmetricKeyDetails], pick(secret, shown)),
    };
  },
  terminal(ends) {
    const all = [];
    const terminal = call(
      "Terminal",
      options =>
        new Bun.Terminal({
          ...options,
          data: (_, x) => all.push(Buffer.from(x)),
          exit: (_, ...how) => log("exit", how),
        }),
      some({ cols: junk(number(99)), rows: number(99) }),
    );
    ends.push(() => terminal.close());
    const use = (name, ...args) => call(name, (...args) => terminal[name](...args), ...args);
    const output = async () => (await sleep(15), log("output", Buffer.concat(all.splice(0))));
    return {
      resize: () => use("resize", junk(number(99)), number(99)),
      raw: () => use("setRawMode", ...cut(0, flag())),
      write: () => (use("write", junk(text(int(40)))), output()),
      flags: (key = pick("input", "output", "local", "control") + "Flags") =>
        call(key, bit => ((terminal[key] ^= bit), terminal[key]), pick(0, 1, 8)),
      run: async () => (
        await wait("run", () => Bun.spawn(["sh", "-c", "stty size; stty -g"], { terminal }).exited),
        output()
      ),
      close: () => chance(0.3) && (use("close"), sleep(5)),
    };
  },
  lookups() {
    const name = () => rarely(pick("localhost", "127.0.0.1", "::1"), "", "LOCALHOST", "127.1", "0", "::ffff:1.2.3.4");
    const options = () =>
      pick(
        undefined,
        junk(pick(0, 4, 6)),
        some({
          family: junk(pick(0, 4, 6, "IPv4")),
          all: flag(),
          verbatim: flag(),
          order: pick("ipv4first", "ipv6first"),
          hints: junk(pick(0, dns.V4MAPPED)),
        }),
      );
    return {
      promise: () => wait("lookup", dns.promises.lookup, name(), options()),
      callback: () =>
        wait(
          "lookupCb",
          (...args) => new Promise(resolve => dns.lookup(...args, (...result) => resolve(result))),
          name(),
          options(),
        ),
    };
  },
  state(ends) {
    ends.push(() => (process.chdir(home), process.umask(0o22)));
    return {
      chdir: () =>
        call(
          "chdir",
          to => (process.chdir(to), [process.cwd(), path.resolve("x"), fs.realpathSync("."), fs.existsSync("é")]),
          odd(pick(home, "d", "l", "é", "d/", "./d/../d", "l/..", "missing", "."), "", null, "a\0", 1),
        ),
      umask: () =>
        call(
          "umask",
          (...args) => [process.umask(...args), process.umask()],
          ...cut(0, pick(0, 0o77, 0o1022, "027", "8")),
        ),
      title: () => call("title", x => ((process.title = x), process.title), text(int(9)).toWellFormed()),
      kill: () =>
        call("kill", process.kill, odd(4194305, "4194305", 1.5, "x"), junk(pick(0, "SIGTERM", "sigterm", 99))),
      clocks: () => call("hrtime", x => process.hrtime(x).length, junk([1, 2])),
      usage: () => call("cpuUsage", x => Object.keys(process.cpuUsage(x)), junk({ user: junk(1), system: 2 })),
      errno: (name = pick("getSystemErrorName", "getSystemErrorMessage")) =>
        call(name, util[name], junk(-pick(1 + int(140), 3000 + int(15), 4095))),
      user: () => call("userInfo", x => os.userInfo(x).uid, junk({ encoding: "utf8" })),
      warn: () => (
        call(
          "emitWarning",
          process.emitWarning,
          ...cut(
            1,
            pick("a", new RangeError("b")),
            pick("T", "", { type: junk("U"), code: junk("c"), detail: junk("d") }),
            "C",
          ),
        ),
        turn()
      ),
      exception: () =>
        call(
          "DOMException",
          (...args) =>
            (e => [e.name, e.message, e.code, e.cause, `${e}`, e instanceof Error])(new DOMException(...args)),
          ...cut(0, "m", pick("AbortError", "DataCloneError", "x", { name: "TimeoutError", cause: 1 })),
        ),
    };
  },
  listeners(ends) {
    const names = ["a", "SIGUSR2", 1];
    ends.push(() => names.forEach(name => process.removeAllListeners(name)));
    let budget = 9;
    const all = times(3, n => x => (log("heard", n, x), budget-- > 0 && chance(0.4) && one(actions)));
    const change = method =>
      call(method, (name, n) => process[method](name, all[n]) === process, pick(...names), int(3));
    const actions = {
      add: () => change(pick("on", "once", "prependListener", "prependOnceListener")),
      more: () => change("on"),
      remove: () => change(pick("off", "off", "removeAllListeners")),
      emit: () => call("emit", name => process.emit(name, budget), pick(...names)),
      count: () =>
        call(
          "listeners",
          (name, n) => [process.listeners(name).map(f => all.indexOf(f)), process.listenerCount(name, all[n])],
          pick(...names),
          int(5),
        ),
    };
    return actions;
  },
};
main(async () => {
  const ends = [];
  const actions = await pick(...Object.values(SUBJECTS))(ends);
  for (const _ of steps(10)) await one(actions);
  for (const end of ends) end();
});
