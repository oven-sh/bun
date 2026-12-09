"use dough";
const channels = new Map(), OF_BUN = "net.server. net.client. http.client. http.server. http2. console. udp.socket quic. child_process undici: worker_threads node.test: module. process.".split(" ");

/** Nothing is published there. */
function mustBeOwn({ name }) {
  $$check(typeof name !== "string" || !OF_BUN.some(it => name.replace("tracing:", "").startsWith(it)));
}

function guarded(run) {
  try {
    return run();
  } catch (e) {
    process.nextTick(() => {
      throw e;
    });
  }
}

export class Channel {
  constructor(name) {
    Object.assign(this, { _subscribers: undefined, _stores: undefined, name, _index: undefined });
    channels.set(name, this);
  }

  subscribe(listener) {
    if (typeof listener !== "function") $$mustBe("subscription", "of type function", listener);
    mustBeOwn(this);
    this._subscribers = [...(this._subscribers ?? []), listener];
  }

  unsubscribe(listener) {
    const at = this._subscribers?.indexOf(listener) ?? -1;
    if (at >= 0) this._subscribers = this._subscribers.toSpliced(at, 1);
    return at >= 0;
  }

  bindStore(store, transform) {
    mustBeOwn(this);
    (this._stores ??= new Map()).set(store, transform);
  }

  unbindStore(store) {
    return this._stores?.delete(store) ?? false;
  }

  get hasSubscribers() {
    return this._subscribers?.length > 0 || this._stores?.size > 0;
  }

  publish(data) {
    for (const listener of this._subscribers ?? []) guarded(() => listener(data, this.name));
  }

  runStores(data, f, self, ...args) {
    let run = () => (this.publish(data), f.apply(self, args));
    for (const [store, transform] of this._stores ?? []) {
      const next = run;
      run = () => store.run(transform ? guarded(() => transform(data)) : data, next);
    }
    return run();
  }
}

export function channel(name) {
  if (typeof name !== "string" && typeof name !== "symbol") $$mustBe("channel", "one of type string or symbol", name);
  return channels.get(name) ?? new Channel(name);
}

export function hasSubscribers(name) {
  return channels.get(name)?.hasSubscribers ?? false;
}

export function subscribe(name, listener) {
  channel(name).subscribe(listener);
}

export function unsubscribe(name, listener) {
  return channel(name).unsubscribe(listener);
}

const STAGES = ["start", "end", "asyncStart", "asyncEnd", "error"];

class TracingChannel {
  constructor(from) {
    for (const stage of STAGES) Object.defineProperty(this, stage, { value: typeof from === "string" ? channel(`tracing:${from}:${stage}`) : from[stage] });
  }

  get hasSubscribers() {
    return STAGES.some(stage => this[stage].hasSubscribers);
  }

  subscribe(listeners) {
    for (const stage of STAGES) if (listeners[stage]) this[stage].subscribe(listeners[stage]);
  }

  unsubscribe(listeners) {
    return STAGES.map(stage => !listeners[stage] || this[stage].unsubscribe(listeners[stage])).every(Boolean);
  }

  #trace(context, run) {
    return this.start.runStores(context, () => {
      try {
        return run();
      } catch (e) {
        context.error = e;
        this.error.publish(context);
        throw e;
      } finally {
        this.end.publish(context);
      }
    });
  }

  traceSync(f, context = {}, self, ...args) {
    return this.hasSubscribers ? this.#trace(context, () => (context.result = f.apply(self, args))) : f.apply(self, args);
  }

  tracePromise(f, context = {}, self, ...args) {
    if (!this.hasSubscribers) return f.apply(self, args);
    const tell = () => (this.asyncStart.publish(context), this.asyncEnd.publish(context));
    const resolve = result => ((context.result = result), tell(), result);
    const reject = e => void ((context.error = e), this.error.publish(context), tell());
    return this.#trace(context, () => {
      const made = f.apply(self, args);
      if (typeof made?.then !== "function") {
        process.emitWarning(`tracePromise was called with the function '${f.name || "<anonymous>"}', which returned a non-thenable.`);
        return (context.result = made);
      }
      if (!(made instanceof Promise) || made.constructor !== Promise) return made.then(resolve, reject), made;
      return made.then(resolve, e => {
        reject(e);
        throw e;
      });
    });
  }

  traceCallback(f, position = -1, context = {}, self, ...args) {
    if (!this.hasSubscribers) return f.apply(self, args);
    const done = args.at(position), { asyncStart, asyncEnd, error } = this;
    if (typeof done !== "function") $$mustBe("callback", "of type function", done);
    args.splice(position, 1, function (e, result, ...rest) {
      if (e) (context.error = e), error.publish(context);
      else context.result = result;
      return asyncStart.runStores(context, () => {
        try {
          return done.call(this, e, result, ...rest);
        } finally {
          asyncEnd.publish(context);
        }
      });
    });
    return this.#trace(context, () => f.apply(self, args));
  }
}

export function tracingChannel(from) {
  return new TracingChannel(from);
}
