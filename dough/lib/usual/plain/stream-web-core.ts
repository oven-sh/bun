"use dough";
const custom = Symbol.for("nodejs.util.inspect.custom"), S = Symbol("state"), OVER = Symbol("over"), nothing = () => {}, fine = () => Promise.resolve();
const isInvalid = message => $$coded("TypeError", "ERR_INVALID_STATE", "Invalid state: " + message);

function pending() {
  const made = Promise.withResolvers();
  let isOpen = true;
  return {
    promise: made.promise,
    get isOpen() {
      return isOpen;
    },
    resolve: value => ((isOpen = false), made.resolve(value)),
    reject: reason => ((isOpen = false), made.promise.then(undefined, nothing), made.reject(reason)),
  };
}

function settled(how, value) {
  const made = pending();
  made[how](value);
  return made;
}

function promised(on, name, what, isAdopted) {
  const f = on[name];
  if (f === undefined) return fine;
  if (typeof f !== "function") throw new TypeError(`The ${what}'s '${name}' property must be a function`);
  return (...args) => {
    try {
      const result = f.apply(on, args);
      return isAdopted ? new Promise(resolve => resolve(result)) : Promise.resolve(result);
    } catch (e) {
      return Promise.reject(e);
    }
  };
}

function markOf(strategy, otherwise) {
  const mark = strategy?.highWaterMark === undefined ? otherwise : Number(strategy.highWaterMark);
  if (mark !== mark || mark < 0) throw new RangeError("The queuing strategy's highWaterMark must be a non-negative, non-NaN number");
  return mark;
}

function sizeOf(strategy) {
  const size = strategy?.size;
  return size === undefined ? () => 1 : chunk => size(chunk);
}

function enqueue(s, value, size) {
  size = Number(size);
  if (!(size >= 0) || size === Infinity) throw new RangeError("The queuing strategy's chunk size must be a non-negative, finite number");
  s.queue.push({ value, size });
  s.total += size;
}

function dequeue(s) {
  const { value, size } = s.queue.shift();
  s.total = Math.max(s.total - size, 0);
  return value;
}

export function tagged(...all) {
  for (const it of all) {
    for (const key of Object.getOwnPropertyNames(it.prototype)) if (key !== "constructor") Object.defineProperty(it.prototype, key, { enumerable: true });
    Object.defineProperty(it.prototype, Symbol.toStringTag, { value: it.name, configurable: true });
  }
}

export function shown(kind, about) {
  const value = function (depth, options, inspect) {
    if (depth !== null && depth < 0) return $$check(this.constructor === kind), kind.name + " {}";
    return kind.name + " " + inspect(about(this), { ...options, depth: options.depth == null ? null : options.depth - 1 });
  };
  Object.defineProperty(kind.prototype, custom, { value, writable: true, configurable: true });
}

export class CountQueuingStrategy {
  #mark;

  constructor(init) {
    this.#mark = Number(init.highWaterMark);
  }

  get highWaterMark() {
    return this.#mark;
  }

  get size() {
    return one;
  }
}

export class ByteLengthQueuingStrategy {
  #mark;

  constructor(init) {
    this.#mark = Number(init.highWaterMark);
  }

  get highWaterMark() {
    return this.#mark;
  }

  get size() {
    return lengthOf;
  }
}

const one = { size: () => 1 }.size, lengthOf = { size: chunk => chunk.byteLength }.size;

// ── reading ──

/** What stream-web-bytes.ts adds. Its streams have `into`. */
export const ofBytes = {};

function roomIn(s) {
  return s.state === "errored" ? null : s.state === "closed" ? 0 : s.mark - s.total;
}

function takes(s) {
  return !s.isClosing && s.state === "readable";
}

function wantsMore(s) {
  return takes(s) && s.hasStarted && ((s.reader !== undefined && s.reader.asked.length > 0) || roomIn(s) > 0);
}

function pullIfNeeded(s) {
  if (!wantsMore(s)) return;
  if (s.isPulling) return void (s.pullsAgain = true);
  s.isPulling = true;
  s.pull(s.controller).then(
    () => {
      s.isPulling = false;
      if (s.pullsAgain) (s.pullsAgain = false), pullIfNeeded(s);
    },
    e => failReading(s, e),
  );
}

function forget(s) {
  s.pull = s.cancel = fine;
}

function closeNow(s) {
  s.state = "closed";
  if (s.reader === undefined) return;
  s.reader.closed.resolve();
  if (!s.reader.bringsBuffers) for (const each of s.reader.asked.splice(0)) each.close();
}

function failReading(s, e) {
  if (s.state !== "readable") return;
  if (s.into) ofBytes.clear(s);
  s.queue = [];
  s.total = 0;
  forget(s);
  s.state = "errored";
  s.error = e;
  if (s.reader === undefined) return;
  s.reader.closed.reject(e);
  for (const each of s.reader.asked.splice(0)) each.error(e);
}

function closeReading(s) {
  if (!takes(s)) return;
  s.isClosing = true;
  if (s.queue.length === 0) forget(s), closeNow(s);
}

function give(s, chunk) {
  if (!takes(s)) return;
  if (s.reader !== undefined && s.reader.asked.length > 0) s.reader.asked.shift().chunk(chunk);
  else {
    try {
      enqueue(s, chunk, s.size(chunk));
    } catch (e) {
      failReading(s, e);
      throw e;
    }
  }
  pullIfNeeded(s);
}

function take(s) {
  const chunk = dequeue(s);
  if (s.isClosing && s.queue.length === 0) forget(s), closeNow(s);
  else pullIfNeeded(s);
  return chunk;
}

function ask(s, request) {
  s.isDisturbed = true;
  if (s.state === "closed") return request.close();
  if (s.state === "errored") return request.error(s.error);
  if (s.queue.length === 0) return s.into && ofBytes.allot(s), s.reader.asked.push(request), pullIfNeeded(s);
  request.chunk(take(s));
}

function cancelReading(s, reason) {
  s.isDisturbed = true;
  if (s.state === "closed") return fine();
  if (s.state === "errored") return Promise.reject(s.error);
  closeNow(s);
  for (const each of s.reader?.asked.splice(0) ?? []) each.close();
  if (s.into) ofBytes.clear(s);
  s.queue = [];
  s.total = 0;
  const result = s.cancel(reason);
  forget(s);
  return result.then(nothing);
}

function acquire(s) {
  if (s.reader !== undefined) throw isInvalid("ReadableStream is locked");
  return (s.reader = { stream: s, asked: [], closed: s.state === "readable" ? pending() : s.state === "closed" ? settled("resolve") : settled("reject", s.error) });
}

function release(r) {
  const s = r.stream, e = isInvalid("Reader released");
  if (s.state === "readable") r.closed.reject(e);
  else r.closed = settled("reject", e);
  if (s.into) ofBytes.release(s);
  s.reader = r.stream = undefined;
  for (const each of r.asked.splice(0)) each.error(isInvalid("Releasing reader"));
}

function begin(s, start, fail, go) {
  const result = start();
  new Promise(resolve => resolve(result)).then(() => ((s.hasStarted = true), go(s)), e => fail(s, e));
}

function readable(stream, start, pull, cancel, mark, size, kind = ReadableStreamDefaultController, more) {
  const s = (stream[S] = { face: stream, state: "readable", error: undefined, reader: undefined, isDisturbed: false, queue: [], total: 0, hasStarted: false, isClosing: false, isPulling: false, pullsAgain: false, pull, cancel, mark, size });
  Object.assign(s, more).givesQueued = kind === ReadableStreamDefaultController;
  s.controller = Object.create(kind.prototype);
  s.controller[S] = s;
  begin(s, () => start(s.controller), failReading, pullIfNeeded);
  return stream;
}

function madeReadable(start, pull, cancel, mark = 1, size = one) {
  return readable(Object.create(ReadableStream.prototype), start, pull, cancel, mark, size);
}

class Controlling {
  constructor() {
    throw new TypeError("Illegal constructor");
  }
}

export class ReadableStreamDefaultController extends Controlling {
  get desiredSize() {
    return roomIn(this[S]);
  }

  close() {
    if (!takes(this[S])) throw isInvalid("Controller is already closed");
    closeReading(this[S]);
  }

  enqueue(chunk) {
    if (!takes(this[S])) throw isInvalid("Controller is already closed");
    give(this[S], chunk);
  }

  error(e) {
    failReading(this[S], e);
  }
}

export class ReadableStreamDefaultReader {
  constructor(stream) {
    this[S] = acquire(stream[S]);
  }

  get closed() {
    return this[S].closed.promise;
  }

  cancel(reason) {
    return this[S].stream ? cancelReading(this[S].stream, reason) : Promise.reject(isInvalid("The reader is not attached to a stream"));
  }

  read() {
    if (!this[S].stream) return Promise.reject(isInvalid("The reader is not attached to a stream"));
    const { promise, resolve, reject } = Promise.withResolvers();
    ask(this[S].stream, { chunk: value => resolve({ value, done: false }), close: () => resolve({ value: undefined, done: true }), error: reject });
    return promise;
  }

  releaseLock() {
    if (this[S].stream) release(this[S]);
  }
}

function pipe(from, to, options) {
  const { preventClose, preventAbort, preventCancel, signal } = options ?? {}, r = acquire(from), w = acquireWriter(to), done = Promise.withResolvers();
  let isReading = false, isEnding = false, hasActed = false, isOver = false, wasPutOff = false, unwritten = 0, actions, failure;
  const finish = why => {
    if (isOver) return;
    isOver = true;
    signal?.removeEventListener("abort", abort);
    releaseWriter(w);
    release(r);
    if (why) done.reject(why.reason);
    else done.resolve();
  };
  const act = () => {
    if (hasActed) return;
    hasActed = true;
    const all = actions.map(it => it());
    let left = all.length;
    if (left === 0) finish(failure);
    for (const each of all) each.then(() => void (--left === 0 && finish(failure)), reason => finish({ reason }));
  };
  const actIfWritten = () => queueMicrotask(() => void (unwritten === 0 && act()));
  const end = (all, why) => {
    if (isEnding) return;
    isEnding = true;
    actions = all;
    failure = why;
    if (to.state !== "writable" || isClosingSoon(to)) act();
    else if (unwritten === 0) actIfWritten();
  };
  const abort = () => {
    const { reason } = signal, all = [];
    if (!preventAbort) all.push(() => (to.state === "writable" ? abortWriting(to, reason) : fine()));
    if (!preventCancel) all.push(() => (from.state === "readable" ? cancelReading(from, reason) : fine()));
    end(all, { reason });
  };
  const close = () => (isClosingSoon(to) || to.state === "closed" ? fine() : to.state === "errored" ? Promise.reject(to.error) : closeWriting(to));
  const checkSource = () => {
    if (from.state === "errored") end(preventAbort ? [] : [() => abortWriting(to, from.error)], { reason: from.error });
    else if (from.state === "closed") end(preventClose ? [] : [close]);
  };
  const checkDestination = () => {
    if (isEnding || (to.state !== "errored" && to.state !== "closed" && !isClosingSoon(to))) return;
    const reason = to.state === "errored" ? to.error : new TypeError("The destination WritableStream closed before all of the data could be piped to it");
    end(preventCancel ? [] : [() => cancelReading(from, reason)], { reason });
  };
  const written = () => void (--unwritten === 0 && isEnding && (wasPutOff ? queueMicrotask(actIfWritten) : actIfWritten())), asked = { resolve: written, reject: written };
  const put = chunk => {
    if (isOver) return;
    wasPutOff = true;
    write(w, chunk, asked);
    while (!isEnding && to.state === "writable" && !to.isFull && from.givesQueued && from.queue.length > 0 && from.state === "readable") {
      const chunk = take(from);
      if (isOver) break;
      unwritten++;
      wasPutOff = false;
      write(w, chunk, asked);
    }
    isReading = false;
    next();
  };
  const over = () => ((isReading = false), checkSource());
  const request = { chunk: value => void (isOver || (unwritten++, queueMicrotask(() => put(value)))), close: over, error: over };
  const next = () => {
    if (isEnding || isReading || to.state !== "writable") return;
    if (to.isFull) return void (w.whenRoom = next);
    isReading = true;
    ask(from, request);
  };
  from.isDisturbed = true;
  if (signal?.aborted) return abort(), done.promise;
  signal?.addEventListener("abort", abort);
  r.closed.promise.then(checkSource, checkSource);
  w.closed.promise.then(checkDestination, checkDestination);
  if (from.state === "errored") checkSource();
  if (to.state === "errored") checkDestination();
  checkSource();
  checkDestination();
  next();
  return done.promise;
}

function tee(s) {
  const r = acquire(s), cancelled = pending(), sides = [{}, {}];
  let isReading = false, readsAgain = false;
  const pull = () => {
    if (isReading) return (readsAgain = true), fine();
    isReading = true;
    ask(s, {
      chunk: value =>
        queueMicrotask(() => {
          readsAgain = false;
          for (const side of sides) if (!side.isCancelled) give(side.stream[S], s.into && side === sides[1] ? value.slice() : value);
          isReading = false;
          if (readsAgain) pull();
        }),
      close() {
        isReading = false;
        for (const side of sides) if (!side.isCancelled) closeReading(side.stream[S]);
        if (sides.some(side => !side.isCancelled)) cancelled.resolve();
      },
      error: () => (isReading = false),
    });
    return fine();
  };
  for (const side of sides) {
    side.stream = madeReadable(nothing, pull, reason => {
      Object.assign(side, { isCancelled: true, reason });
      if (sides.every(it => it.isCancelled)) cancelled.resolve(cancelReading(s, sides.map(it => it.reason)));
      return cancelled.promise;
    }, s.into ? 0 : 1, s.into ? lengthOf : one);
    side.stream[S].isBranchOfBytes = s.into !== undefined;
  }
  r.closed.promise.then(undefined, e => {
    for (const side of sides) failReading(side.stream[S], e);
    if (sides.some(side => !side.isCancelled)) cancelled.resolve();
  });
  return sides.map(side => side.stream);
}

export function isTouched(stream) {
  return stream[S].isDisturbed;
}

export async function gathered(stream) {
  const all = [];
  for await (const chunk of stream) all.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk instanceof ArrayBuffer ? Buffer.from(chunk) : chunk);
  $$check(all.every(it => it instanceof Uint8Array));
  return Buffer.concat(all);
}

export class ReadableStream {
  constructor(source = {}, strategy) {
    const isOfBytes = source.type === "bytes";
    if (![undefined, "bytes", "direct"].includes(source.type)) throw new TypeError(`'${source.type}' is not a valid underlying source 'type'; expected "bytes", "direct", or undefined`);
    $$check(source.type !== "direct" && (!isOfBytes || ofBytes.Controller));
    const start = controller => source.start?.(controller), pull = promised(source, "pull", "underlying source"), cancel = promised(source, "cancel", "underlying source", true);
    if (isOfBytes) readable(this, start, pull, cancel, markOf(strategy, 0), lengthOf, ofBytes.Controller, ofBytes.begin(source, strategy));
    else readable(this, start, pull, cancel, markOf(strategy, 1), sizeOf(strategy));
  }

  static from(source) {
    const it = $$asyncIterator(source), next = promised(it, "next", "iterator", source[Symbol.asyncIterator] != null);
    const made = madeReadable(
      nothing,
      () => next().then(step => (step.done ? closeReading(made[S]) : give(made[S], step.value))),
      reason => promised(it, "return", "iterator", true)(reason).then(nothing),
      0,
    );
    return made;
  }

  get locked() {
    return this[S].reader !== undefined;
  }

  cancel(reason) {
    return this.locked ? Promise.reject(isInvalid("ReadableStream is locked")) : cancelReading(this[S], reason);
  }

  getReader(options) {
    if (options?.mode === undefined) return new ReadableStreamDefaultReader(this);
    if (`${options.mode}` !== "byob") throw $$coded("TypeError", "ERR_INVALID_ARG_VALUE", "The property 'options.mode' is invalid. Received " + $$inspected(options.mode));
    return $$check(ofBytes.Reader), new ofBytes.Reader(this);
  }

  pipeThrough({ readable, writable }, options) {
    if (this.locked) throw isInvalid("The ReadableStream is locked");
    if (writable.locked) throw isInvalid("The WritableStream is locked");
    pipe(this[S], writable[S], options).then(undefined, nothing);
    return readable;
  }

  pipeTo(to, options) {
    if (this.locked) return Promise.reject(isInvalid("The ReadableStream is locked"));
    if (to.locked) return Promise.reject(isInvalid("The WritableStream is locked"));
    return pipe(this[S], to[S], options);
  }

  tee() {
    return tee(this[S]);
  }

  values(options) {
    const r = acquire(this[S]);
    let last;
    const step = () => {
      if (!r.stream) return settled("resolve", { value: undefined, done: true });
      const made = pending(), later = (how, value) => queueMicrotask(() => made[how](value));
      ask(r.stream, { chunk: value => later("resolve", { value, done: false }), close: () => (release(r), later("resolve", { value: undefined, done: true })), error: e => (release(r), later("reject", e)) });
      return made;
    };
    const leave = value => {
      if (!r.stream) return settled("resolve", { value, done: true });
      const made = pending(), result = options?.preventCancel ? fine() : cancelReading(r.stream, value);
      release(r);
      result.then(() => made.resolve({ value, done: true }), made.reject);
      return made;
    };
    const inTurn = run => {
      if (!last?.isOpen) return (last = run()).promise;
      const before = last, made = (last = pending()), go = () => void run().promise.then(made.resolve, made.reject);
      before.promise.then(go, go);
      return made.promise;
    };
    return {
      [custom]: () => $$check(false),
      next: () => inTurn(step),
      return: value => inTurn(() => leave(value)),
      [Symbol.asyncIterator]() {
        return this;
      },
    };
  }

  [Symbol.asyncIterator](options) {
    return this.values(options);
  }

  async blob() {
    return new Blob([await gathered(this)]);
  }

  async bytes() {
    return new Uint8Array(await gathered(this));
  }

  async json() {
    return JSON.parse(await this.text());
  }

  async text() {
    return new TextDecoder().decode(await gathered(this));
  }
}

// ── writing ──

function isClosingSoon(s) {
  return s.closeAsked !== undefined || s.closing !== undefined;
}

function invite(w) {
  w.ready.resolve();
  if (w.whenRoom !== undefined) queueMicrotask(w.whenRoom);
  w.whenRoom = undefined;
}

function noteRoom(s) {
  const isFull = s.mark - s.total <= 0, w = s.writer;
  if (w !== undefined && isFull !== s.isFull) {
    if (isFull) w.ready = pending();
    else invite(w);
  }
  s.isFull = isFull;
}

function forgetSink(s) {
  s.write = s.close = s.abort = fine;
}

function refuse(w, which, e) {
  if (w[which].isOpen) w[which].reject(e);
  else w[which] = settled("reject", e);
}

function refuseClosing(s) {
  s.closeAsked?.reject(s.error);
  s.closeAsked = undefined;
  s.writer?.closed.reject(s.error);
}

function finishFailing(s) {
  const asked = s.abortAsked;
  s.state = "errored";
  s.queue = [];
  s.total = 0;
  for (const each of s.asked.splice(0)) each.reject(s.error);
  s.abortAsked = undefined;
  if (asked === undefined) return refuseClosing(s);
  if (asked.wasFailing) return asked.reject(s.error), refuseClosing(s);
  const result = s.abort(asked.reason);
  forgetSink(s);
  result.then(() => (asked.resolve(), refuseClosing(s)), e => (asked.reject(e), refuseClosing(s)));
}

function startFailing(s, e) {
  s.state = "erroring";
  s.error = e;
  if (s.writer !== undefined) refuse(s.writer, "ready", e);
  if (s.writing === undefined && s.closing === undefined && s.hasStarted) finishFailing(s);
}

function dealWith(s, e) {
  if (s.state === "writable") startFailing(s, e);
  else finishFailing(s);
}

function failWriting(s, e) {
  if (s.state !== "writable") return;
  forgetSink(s);
  startFailing(s, e);
}

function processClose(s) {
  s.closing = s.closeAsked;
  s.closeAsked = undefined;
  dequeue(s);
  const result = s.close();
  forgetSink(s);
  result.then(
    () => {
      s.closing.resolve();
      s.closing = undefined;
      if (s.state === "erroring") {
        s.error = undefined;
        s.abortAsked?.resolve();
        s.abortAsked = undefined;
      }
      s.state = "closed";
      s.writer?.closed.resolve();
    },
    e => {
      s.closing.reject(e);
      s.closing = undefined;
      s.abortAsked?.reject(e);
      s.abortAsked = undefined;
      dealWith(s, e);
    },
  );
}

function advance(s) {
  if (!s.hasStarted || s.writing !== undefined) return;
  if (s.state === "erroring") return finishFailing(s);
  if (s.queue.length === 0) return;
  if (s.queue[0].value === OVER) return processClose(s);
  s.writing = s.asked.shift();
  s.write(s.queue[0].value, s.controller).then(
    () => {
      s.writing.resolve();
      s.writing = undefined;
      dequeue(s);
      if (!isClosingSoon(s) && s.state === "writable") noteRoom(s);
      advance(s);
    },
    e => {
      if (s.state === "writable") forgetSink(s);
      s.writing.reject(e);
      s.writing = undefined;
      dealWith(s, e);
    },
  );
}

function abortWriting(s, reason) {
  if (s.state === "closed" || s.state === "errored") return fine();
  s.aborter.abort(reason);
  if (s.state === "closed" || s.state === "errored") return fine();
  if (s.abortAsked !== undefined) return s.abortAsked.promise;
  const wasFailing = s.state === "erroring", asked = (s.abortAsked = { ...Promise.withResolvers(), wasFailing, reason: wasFailing ? undefined : reason });
  if (!wasFailing) startFailing(s, reason);
  return asked.promise;
}

function closeWriting(s) {
  if (s.state === "closed" || s.state === "errored") return Promise.reject(isInvalid("Cannot close a WritableStream that is closed or errored"));
  const asked = (s.closeAsked = Promise.withResolvers());
  if (s.writer !== undefined && s.isFull && s.state === "writable") invite(s.writer);
  enqueue(s, OVER, 0);
  advance(s);
  return asked.promise;
}

function write(w, chunk, asked = Promise.withResolvers()) {
  const s = w.stream;
  let size = 1;
  try {
    size = s.size(chunk);
  } catch (e) {
    failWriting(s, e);
  }
  const refused = e => (asked.reject(e), asked.promise);
  if (s !== w.stream) return refused(isInvalid("Writer is not bound to a WritableStream"));
  if (s.state === "errored") return refused(s.error);
  if (isClosingSoon(s) || s.state === "closed") return refused(new TypeError("Cannot write to a WritableStream that is closing or closed"));
  if (s.state === "erroring") return refused(s.error);
  s.asked.push(asked);
  try {
    enqueue(s, chunk, size);
  } catch (e) {
    failWriting(s, e);
    return asked.promise;
  }
  if (!isClosingSoon(s) && s.state === "writable") noteRoom(s);
  advance(s);
  return asked.promise;
}

function acquireWriter(s) {
  if (s.writer !== undefined) throw isInvalid("WritableStream is locked");
  const ready = s.state === "writable" ? (!isClosingSoon(s) && s.isFull ? pending() : settled("resolve")) : s.state === "closed" ? settled("resolve") : settled("reject", s.error);
  return (s.writer = { stream: s, ready, whenRoom: undefined, closed: s.state === "closed" ? settled("resolve") : s.state === "errored" ? settled("reject", s.error) : pending() });
}

function releaseWriter(w) {
  const e = isInvalid("Writer has been released");
  refuse(w, "ready", e);
  refuse(w, "closed", e);
  w.stream.writer = undefined;
  w.stream = undefined;
}

function writable(stream, start, write, close, abort, mark, size) {
  const s = (stream[S] = { face: stream, state: "writable", error: undefined, writer: undefined, asked: [], writing: undefined, closeAsked: undefined, closing: undefined, abortAsked: undefined, isFull: false });
  Object.assign(s, { queue: [], total: 0, hasStarted: false, aborter: new AbortController(), write, close, abort, mark, size, controller: Object.create(WritableStreamDefaultController.prototype) });
  s.controller[S] = s;
  noteRoom(s);
  begin(s, () => start(s.controller), (it, e) => ((s.hasStarted = true), dealWith(s, e)), advance);
  return stream;
}

export class WritableStreamDefaultController extends Controlling {
  get signal() {
    return this[S].aborter.signal;
  }

  error(e) {
    failWriting(this[S], e);
  }
}

export class WritableStreamDefaultWriter {
  constructor(stream) {
    this[S] = acquireWriter(stream[S]);
  }

  #with(use) {
    return this[S].stream ? use(this[S].stream) : Promise.reject(isInvalid("Writer is not bound to a WritableStream"));
  }

  get closed() {
    return this[S].closed.promise;
  }

  get desiredSize() {
    const s = this[S].stream;
    if (!s) throw isInvalid("Writer is not bound to a WritableStream");
    return s.state === "errored" || s.state === "erroring" ? null : s.state === "closed" ? 0 : s.mark - s.total;
  }

  get ready() {
    return this[S].ready.promise;
  }

  abort(reason) {
    return this.#with(s => abortWriting(s, reason));
  }

  close() {
    return this.#with(s => (isClosingSoon(s) ? Promise.reject(isInvalid("Cannot close a WritableStream that is already closing")) : closeWriting(s)));
  }

  releaseLock() {
    if (this[S].stream) releaseWriter(this[S]);
  }

  write(chunk) {
    return this.#with(() => write(this[S], chunk));
  }
}

export class WritableStream {
  constructor(sink = {}, strategy) {
    writable(this, controller => sink.start?.(controller), ...["write", "close", "abort"].map(name => promised(sink, name, "underlying sink", name === "abort")), markOf(strategy, 1), sizeOf(strategy));
  }

  get locked() {
    return this[S].writer !== undefined;
  }

  abort(reason) {
    return this.locked ? Promise.reject(isInvalid("Cannot abort a locked WritableStream")) : abortWriting(this[S], reason);
  }

  close() {
    if (this.locked) return Promise.reject(isInvalid("Cannot close a locked WritableStream"));
    return isClosingSoon(this[S]) ? Promise.reject(isInvalid("Cannot close a WritableStream that is already closing")) : closeWriting(this[S]);
  }

  getWriter() {
    return new WritableStreamDefaultWriter(this);
  }
}

// ── both ──

function hold(t, isHeld) {
  t.change?.resolve();
  t.change = Promise.withResolvers();
  t.isHeld = isHeld;
}

function failInput(t, e) {
  t.transform = t.flush = t.cancel = fine;
  failWriting(t.input, e);
  if (t.isHeld) hold(t, false);
}

function failBoth(t, e) {
  failReading(t.output, e);
  failInput(t, e);
}

function pass(t, chunk) {
  if (!takes(t.output)) throw isInvalid("Unable to enqueue");
  try {
    give(t.output, chunk);
  } catch (e) {
    failInput(t, e);
    throw t.output.error;
  }
  if (!wantsMore(t.output) && !t.isHeld) hold(t, true);
}

export class TransformStreamDefaultController extends Controlling {
  get desiredSize() {
    return roomIn(this[S].output);
  }

  enqueue(chunk) {
    pass(this[S], chunk);
  }

  error(e) {
    failBoth(this[S], e);
  }

  terminate() {
    closeReading(this[S].output);
    failInput(this[S], new TypeError("The TransformStream has been terminated"));
  }
}

export class TransformStream {
  constructor(transformer = {}, forInput, forOutput) {
    const started = Promise.withResolvers(), controller = Object.create(TransformStreamDefaultController.prototype), start = () => started.promise;
    const t = (this[S] = controller[S] = { face: this, isHeld: undefined, change: undefined, finish: undefined, flush: promised(transformer, "flush", "transformer", true), cancel: promised(transformer, "cancel", "transformer", true) });
    t.transform = promised(transformer.transform === undefined ? { transform: chunk => pass(t, chunk) } : transformer, "transform", "transformer", true);
    const transform = chunk => t.transform(chunk, controller).then(undefined, e => (failBoth(t, e), Promise.reject(e)));
    const write = chunk => (!t.isHeld ? transform(chunk) : t.change.promise.then(() => (t.input.state === "erroring" ? Promise.reject(t.input.error) : transform(chunk))));
    const end = (run, other, after, fail) => {
      if (t.finish !== undefined) return t.finish.promise;
      const finish = (t.finish = Promise.withResolvers()), result = run();
      t.transform = t.flush = t.cancel = fine;
      result.then(() => (other.state === "errored" ? finish.reject(other.error) : (after(), finish.resolve())), e => (fail(e), finish.reject(e)));
      return finish.promise;
    };
    const failOutput = e => failReading(t.output, e), letGo = e => (failWriting(t.input, e), t.isHeld && hold(t, false));
    const close = () => end(() => t.flush(controller), t.output, () => closeReading(t.output), failOutput);
    const abort = reason => end(() => t.cancel(reason), t.output, () => failOutput(reason), failOutput);
    t.writable = writable(Object.create(WritableStream.prototype), start, write, close, abort, markOf(forInput, 1), sizeOf(forInput));
    t.readable = madeReadable(start, () => (hold(t, false), t.change.promise), reason => end(() => t.cancel(reason), t.input, () => letGo(reason), letGo), markOf(forOutput, 0), sizeOf(forOutput));
    t.input = t.writable[S];
    t.output = t.readable[S];
    hold(t, true);
    started.resolve(transformer.start?.(controller));
  }

  get readable() {
    return this[S].readable;
  }

  get writable() {
    return this[S].writable;
  }
}

tagged(CountQueuingStrategy, ByteLengthQueuingStrategy, ReadableStream, ReadableStreamDefaultReader, ReadableStreamDefaultController);
tagged(WritableStream, WritableStreamDefaultWriter, WritableStreamDefaultController, TransformStream, TransformStreamDefaultController);

for (const it of [CountQueuingStrategy, ByteLengthQueuingStrategy]) shown(it, ({ highWaterMark }) => ({ highWaterMark }));
shown(ReadableStream, it => ({ locked: it.locked, state: it[S].state, supportsBYOB: it[S].into !== undefined || it[S].isBranchOfBytes === true }));
shown(ReadableStreamDefaultReader, ({ [S]: r }) => ({ stream: r.stream?.face, readRequests: r.asked.length, close: r.closed.promise }));
shown(ReadableStreamDefaultController, () => ({}));
shown(WritableStream, it => ({ locked: it.locked, state: it[S].state }));
shown(WritableStreamDefaultWriter, it => ({ stream: it[S].stream?.face, close: it.closed, ready: it.ready, desiredSize: it[S].stream ? it.desiredSize : null }));
shown(WritableStreamDefaultController, it => ({ stream: it[S].face }));
shown(TransformStream, it => ({ readable: it.readable, writable: it.writable, backpressure: it[S].isHeld }));
shown(TransformStreamDefaultController, it => ({ stream: it[S].face }));

export const inside = { S, custom, isInvalid, roomIn, takes, enqueue, pullIfNeeded, forget, closeNow, closeReading, failReading, take, acquire, release, cancelReading };

$$lacks(ReadableStreamDefaultReader.prototype, "readMany");
