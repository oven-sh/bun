// node:stream, its adapters and node:readline. Most of that is Bun's own code, so this tests how it is compiled and what it stands on.

import { createInterface, emitKeypressEvents } from "node:readline";
import {
  addAbortSignal,
  compose,
  Duplex,
  finished,
  PassThrough,
  pipeline,
  Readable,
  Transform,
  Writable,
} from "node:stream";
import { StringDecoder } from "node:string_decoder";
import {
  bytes,
  call,
  chance,
  cut,
  encoding,
  int,
  junk,
  log,
  main,
  nothing,
  one,
  pick,
  pieces,
  rarely,
  some,
  steps,
  text,
  turn,
  watch,
} from "./kit.js";

/** Data must not go in a circle. */
const isFree = s => !!s && !s.isComposed;
main(async () => {
  const [all, gates, abort] = [[], [], new AbortController()];
  let budget = 80;
  const chunk = () =>
    junk(pick(text(int(9)), bytes(int(9)), new Uint8Array(bytes(3)), rarely("x\n", "\x1b[A", "\x1b[1;5C", "\x7f")));
  const hook =
    (name, manner = rarely(int(3), 3)) =>
    (...args) => {
      const done = args.pop();
      if (budget-- < 0) return;
      log(name, manner, args);
      const end = () => done(manner === 3 ? new Error(name) : null, name === "transform" ? args[0] : undefined);
      manner === 1 ? process.nextTick(end) : manner === 2 ? gates.push(end) : end();
    };
  const options = (left = int(5)) => ({
    ...some(
      {
        highWaterMark: int(8),
        objectMode: true,
        encoding: encoding(),
        autoDestroy: false,
        emitClose: false,
        decodeStrings: false,
        allowHalfOpen: false,
        signal: abort.signal,
        destroy: hook("destroy"),
        construct: hook("construct"),
      },
      0.15,
    ),
  });
  const source = (left = int(5), ends = chance(0.6)) => ({
    read() {
      if (left-- > 0) this.push(chunk());
      else if (ends) this.push(null);
    },
  });
  const sink = () => ({ write: hook("write"), ...some({ writev: hook("writev"), final: hook("final") }) });
  function adopt(s) {
    const id = all.push(s) - 1;
    for (const event of ["error", "end", "finish", "close", "drain", "unpipe"])
      s.on(event, x => budget-- > 0 && log(event, id, event === "error" && x));
  }
  const MAKERS = {
    Readable: () => new Readable({ ...options(), ...source() }),
    Writable: () => new Writable({ ...options(), ...sink() }),
    Duplex: () => new Duplex({ ...options(), ...source(), ...sink() }),
    Transform: () => new Transform({ ...options(), transform: hook("transform"), ...some({ flush: hook("flush") }) }),
    PassThrough: () => new PassThrough(options()),
    from: () => Readable.from(pick(chunk(), [chunk(), chunk()])),
  };
  const make = (key = pick(...Object.keys(MAKERS))) => call(key, () => adopt(MAKERS[key]()));
  const method =
    (key, ...args) =>
    (k = int(all.length)) =>
      all[k]?.[key] &&
      call(key, (k, ...a) => (r => (typeof r?.on === "function" ? 0 : r))(all[k][key](...a)), k, ...args);
  const note =
    name =>
    (...args) =>
      budget-- > 0 && log(name, ...args);
  for (const _ of steps(2)) make();
  for (const _ of steps(16)) {
    const k = int(all.length);
    // Data only flows to a later stream, so that it cannot go in circles.
    const [s, later] = [all[k], pick(...all.slice(k + 1).filter(x => x.write))];
    const withSource = (label, f) => () => s?.read && (log(`>${label}`, k), watch(label, f));
    one([
      make,
      method("write", chunk(), ...cut(0, note("written"))),
      method("write", text(4), encoding()),
      method("end", ...cut(0, chunk(), note("ended"))),
      method("read", ...cut(0, int(6))),
      method("push", rarely(chunk(), null)),
      method("unshift", chunk()),
      method(pick("pause", "resume", "cork", "uncork", "unpipe")),
      method("setEncoding", encoding()),
      method("on", pick("data", "readable"), note("got")),
      () => chance(0.4) && method("destroy", ...cut(0, new Error("destroyed")))(),
      withSource("pipe", () => isFree(later) && void s.pipe(later)),
      withSource("pipeline", () => isFree(later) && void pipeline(s, later, note("pipeline ends"))),
      withSource("compose", () => isFree(later) && adopt(Object.assign(compose(s, later), { isComposed: true }))),
      withSource("iterate", async (n = int(4)) => {
        for await (const x of s) if ((log("item", x), !n--)) break;
      }),
      withSource("operators", () =>
        s
          .map(async x => x)
          .filter(Boolean)
          .take(3)
          .toArray(),
      ),
      withSource(
        "lines",
        () =>
          void createInterface({ input: s, crlfDelay: Infinity })
            .on("line", note("line"))
            .on("error", nothing)
            .on("close", note("no lines")),
      ),
      () => s && call("finished", () => void finished(s, note("is finished"))),
      () => s && chance(0.2) && call("abort", () => (addAbortSignal(abort.signal, s), abort.abort())),
      () => gates.shift()?.(),
      () => gates.shift()?.(),
      () =>
        s &&
        log(
          "state",
          k,
          s.readableLength,
          s.writableLength,
          s.readableFlowing,
          s.destroyed,
          s.errored,
          s.writableNeedDrain,
        ),
      () =>
        call(
          "StringDecoder",
          (name, list, d = new StringDecoder(name)) => [list.map(b => d.write(b)), d.end()],
          encoding(),
          pieces(bytes(int(14))),
        ),
    ]);
    if (chance(0.5)) await turn();
  }
  await turn();
  budget = -1;
});
