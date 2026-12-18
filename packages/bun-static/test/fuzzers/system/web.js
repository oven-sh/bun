// Web streams: sources, sinks and transformers that misbehave, under any sequence of calls.

import {
  bytes,
  call,
  chance,
  int,
  isWild,
  junk,
  log,
  main,
  one,
  pick,
  rarely,
  some,
  sortLatest,
  steps,
  text,
  times,
  turn,
  watch,
} from "./kit.js";

main(async () => {
  const [readables, writables, readers, writers, controllers, iterators, gates] = times(7, () => []);
  const abort = new AbortController();
  // Bun saves some of the standard's jobs. So everything settles after each step, in any order.
  const settle = async () => (await turn(), sortLatest());
  let [budget, count] = [60, 0];
  const chunk = () => `c${count++}`;
  const use = (c, key) => c?.[key] && call(`controller.${key}`, () => (c[key](chunk()), c.desiredSize));
  function hook(name, ...uses) {
    const [ending, keys] = [rarely(int(4), 4, 5), times(int(3), () => rarely(uses[0], ...uses))];
    return (...args) => {
      const c = args.find(x => typeof x?.error === "function");
      if (budget-- < 0) return new Promise(() => {});
      log(
        name,
        ["returns", "returns", "resolves", "waits", "throws", "rejects"][ending],
        args.filter(x => x !== c),
        c?.desiredSize,
      );
      if (c && !controllers.includes(c))
        (controllers.push(c), c.signal?.addEventListener("abort", () => log("signal", c.signal.reason)));
      for (const key of keys) use(c, key);
      if (ending === 4) throw name;
      return ending === 2
        ? Promise.resolve()
        : ending === 3
          ? new Promise((...both) => gates.push(both))
          : ending === 5
            ? Promise.reject(name)
            : undefined;
    };
  }
  const strategy = (n = rarely(2, 0, 0.1, NaN, -1, "3", Infinity)) =>
    pick(
      undefined,
      some({ highWaterMark: pick(0, 1, 3, Infinity), size: () => n }),
      new CountQueuingStrategy({ highWaterMark: int(3) }),
    );
  /** A pipe only leads to a later readable, so that chunks do not go in a circle. */
  const outlets = new Map();
  const pair = t => (outlets.set(t.writable, readables.push(t.readable) - 1), writables.push(t.writable));
  const MAKERS = {
    readable: () =>
      call(
        "ReadableStream",
        (...a) => readables.push(new ReadableStream(...a)),
        some(
          {
            start: hook("start", "enqueue", "close", "error"),
            pull: hook("pull", "enqueue", "close", "error"),
            cancel: hook("cancel"),
          },
          0.8,
        ),
        strategy(),
      ),
    writable: () =>
      call(
        "WritableStream",
        (...a) => writables.push(new WritableStream(...a)),
        some(
          {
            start: hook("sink.start", "", "error"),
            write: hook("sink.write", "", "error"),
            close: hook("sink.close"),
            abort: hook("sink.abort"),
          },
          0.8,
        ),
        strategy(),
      ),
    transform: () =>
      call(
        "TransformStream",
        (...a) => pair(new TransformStream(...a)),
        some(
          {
            start: hook("t.start", "", "enqueue", "error"),
            transform: hook("t.transform", "enqueue", "terminate", "error"),
            flush: hook("t.flush", "enqueue", "terminate", "error"),
            cancel: hook("t.cancel"),
          },
          0.7,
        ),
        strategy(),
        strategy(),
      ),
    from: () =>
      call(
        "from",
        (kind, list) =>
          readables.push(
            ReadableStream.from(
              kind
                ? list
                : (async function* () {
                    try {
                      yield* list;
                    } finally {
                      log("generator ends");
                    }
                  })(),
            ),
          ),
        int(2),
        times(int(4), chunk),
      ),
    encoder: () => call("TextEncoderStream", () => pair(new TextEncoderStream()), 0),
  };
  const on = (list, label, f) => () => {
    const k = int(list.length);
    if (list.length) (log(`>${label}`, k), watch(label, () => f(list[k])));
  };
  const options = (
    o = some({ preventClose: true, preventAbort: true, preventCancel: true, signal: abort.signal }, 0.25),
  ) => (log(">options", o), o);
  const lock = (list, x) => (list.push(x), watch("closed", () => x.closed));
  const read = on(readers, "read", r => r.read());
  const write = on(writers, "write", w => w.write(junk(chunk())));
  const control = (k = int(controllers.length)) =>
    log(">control", k) ?? use(controllers[k], pick("enqueue", "enqueue", "enqueue", "close", "error", "terminate"));
  const gate = (fails = +chance(0.2)) => gates.length && (log(">gate", fails), gates.shift()[fails]("gate"));
  const ACTIONS = [
    () => one(MAKERS),
    read,
    read,
    read,
    write,
    write,
    write,
    control,
    control,
    gate,
    gate,
    on(readables, "getReader", s => lock(readers, s.getReader())),
    on(readables, "getReader", s => s.locked || lock(readers, new ReadableStreamDefaultReader(s))),
    on(writables, "getWriter", s => lock(writers, s.getWriter())),
    on(writables, "getWriter", s => s.locked || lock(writers, new WritableStreamDefaultWriter(s))),
    on(readables, "stream.cancel", s => chance(0.4) && s.cancel("canceled")),
    on(readables, "tee", s => readables.push(...s.tee())),
    on(
      readables,
      "pipeTo",
      (s, to = pick(...writables)) => to && !(outlets.get(to) <= readables.indexOf(s)) && s.pipeTo(to, options()),
    ),
    on(readables, "pipeThrough", s => readables.push(s.pipeThrough(new TransformStream(), options()))),
    on(readables, "values", s => iterators.push(s.values(options()))),
    on(iterators, "next", i => i.next()),
    on(iterators, "next", i => i.next()),
    on(iterators, "return", i => i.return("returned")),
    on(readers, "reader.cancel", r => r.cancel("canceled")),
    on(readers, "reader.releaseLock", r => (r.releaseLock(), r.closed)),
    on(writers, "writer.releaseLock", w => (w.releaseLock(), w.closed)),
    on(writers, "ready", w => (log("desiredSize", w.desiredSize), w.ready)),
    on(writers, "writer.close", w => w.close()),
    on(writers, "writer.abort", w => w.abort("aborted")),
    on(writables, "stream.end", s => chance(0.4) && (chance(0.5) ? s.close() : s.abort("aborted"))),
    () => chance(0.3) && (log(">signal"), abort.abort("signal")),
  ];
  for (const _ of steps(2)) one(MAKERS);
  for (const _ of steps(30)) {
    pick(...ACTIONS)();
    await settle();
  }
  await turn();
  log(
    "locked",
    [...readables, ...writables].map(s => +s.locked),
  );
  budget = -1;
});
