/** What `promisify(f)(...args)` stands for: see compiler/sugar.ts */
export function $$promised(start: (done: (failure?: unknown, value?: unknown) => void) => unknown): Promise<unknown> {
  return new Promise<unknown>((resolve, reject) => check(!(start((failure?: unknown, value?: unknown) => (failure ? reject(failure) : resolve(value))) instanceof Promise)));
}

/** For what cannot fail */
export function $$promisedAnswer(start: (done: (value?: unknown) => void) => unknown): Promise<unknown> {
  return $$promised(done => start((value?: unknown) => done(undefined, value)));
}

/** For what calls back with two values */
export function $$promisedPair(start: (done: (failure?: unknown, a?: unknown, b?: unknown) => void) => unknown, first: string, second: string): Promise<unknown> {
  return $$promised(done =>
    start((failure?: unknown, a?: unknown, b?: unknown) => {
      const made: $Shared<$Record<unknown>> = new $Record<unknown>();
      made.$set(first, a);
      made.$set(second, b);
      done(failure, made);
    }),
  );
}

export function $$after<T extends Copy>(delay: number | undefined, value: T): Promise<T> {
  return new Promise<T>(resolve => void setTimeout(() => resolve(value), delay));
}

export function $$soon<T extends Copy>(value: T): Promise<T> {
  return new Promise<T>(resolve => void setImmediate(() => resolve(value)));
}

class Falsy extends Error {
  reason: unknown;
  code: string;

  constructor(reason: unknown) {
    super("Promise was rejected with a falsy value");
    this.reason = reason;
    this.code = "ERR_FALSY_VALUE_REJECTION";
  }

  $isNameless(): void {}

  $eachOwn(visit): void {
    visit("reason", this.reason);
    visit("code", this.code);
  }
}

/** What `callbackify(f)(...args, done)` stands for */
export function $$calledBack(made, done): void {
  made.then(
    value => process.nextTick(done, null, value),
    (reason: unknown) => process.nextTick(done, (reason || new Falsy(reason)) as Error),
  );
}
