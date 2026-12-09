import { AbortSignal } from "./abort.ts";
import { $AbortError } from "./coded.ts";
import * as timers from "./timers.ts";

function after<T, H>(start: (run: Own<() => void>) => H, value: Own<T>, options): Promise<T> {
  const signal: AbortSignal | undefined = options !== undefined && "signal" in options ? options.signal : undefined, promise = new Promise<T>();
  if (options !== undefined && "ref" in options) check(options.ref === undefined || typeof options.ref === "boolean");
  if (signal?.aborted === true) return promise.$fail(new $AbortError(signal.reason)), promise;
  const timer = start(() => promise.$settleBy(() => value));
  if (options !== undefined && "ref" in options && options.ref === false) timer.unref();
  if (signal === undefined) return promise;
  const cancel = (): void => (timer[Symbol.dispose](), promise.$fail(new $AbortError(signal.reason)));
  signal.addEventListener("abort", cancel);
  return promise.finally(() => signal.removeEventListener("abort", cancel));
}

export function setTimeout<T extends Copy = undefined, D extends Copy = number>(delay?: D, value?: T, options?): Promise<T> {
  check(delay === undefined || typeof delay === "number");
  return after<T, timers.Timer>(run => timers.setTimeout(run, delay ?? 1), value as T, options);
}

export function setImmediate<T extends Copy = undefined>(value?: T, options?): Promise<T> {
  return after<T, timers.$Immediate>(run => timers.setImmediate(run), value as T, options);
}

export async function* setInterval<T extends Copy = undefined>(delay: number = 1, value?: T, options?): AsyncGenerator<T> {
  const signal: AbortSignal | undefined = options !== undefined && "signal" in options ? options.signal : undefined;
  if (signal?.aborted === true) throw new $AbortError(signal.reason);
  let due = 0, waiting: Promise<undefined> | null = null;
  const timer = timers.setInterval(() => {
    due++;
    waiting?.$accept(undefined);
    waiting = null;
  }, delay);
  const cancel = (): void => {
    timers.clearTimeout(timer);
    waiting?.$fail(new $AbortError(signal!.reason));
    waiting = null;
  };
  if (options !== undefined && "ref" in options && options.ref === false) timer.unref();
  signal?.addEventListener("abort", cancel);
  try {
    while (signal?.aborted !== true) {
      if (due === 0) await (waiting = new Promise<undefined>());
      for (; due > 0; due--) yield value as T;
    }
    throw new $AbortError(signal.reason);
  } finally {
    timers.clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

export abstract class scheduler {
  static wait(delay: number, options?): Promise<undefined> {
    return setTimeout(delay, undefined, options);
  }

  static yield(): Promise<undefined> {
    return setImmediate(undefined);
  }
}
