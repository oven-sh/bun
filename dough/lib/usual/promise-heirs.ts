// Promises of classes that extend Promise, for programs without types
type List = $Placed<unknown[]>;

class Capability {
  promise: unknown = undefined;
  resolve: unknown = undefined;
  reject: unknown = undefined;
}

function capabilityOf(maker: unknown): Capability {
  const made = new Capability();
  made.promise = $new(maker, (resolve?: unknown, reject?: unknown): void => {
    if (made.resolve !== undefined || made.reject !== undefined) throw new TypeError($unknownMessage());
    made.resolve = resolve;
    made.reject = reject;
  });
  if (typeof made.resolve !== "function" || typeof made.reject !== "function") throw new TypeError($unknownMessage());
  return made;
}

function speciesOf(p: unknown): unknown {
  const maker = p.constructor;
  if (maker === undefined) return $promiseMaker();
  if (maker === null || (typeof maker !== "object" && typeof maker !== "function")) throw new TypeError($unknownMessage());
  return maker === $promiseMaker() ? maker : (maker[$$wellKnown("@@species")] ?? $promiseMaker());
}

function asPlain(p: unknown): Promise<unknown> {
  return $asMade(p, (it): Promise<unknown> => ($isPromise(it) ? it : (p as Promise<unknown>)));
}

function then(p: unknown, ok: unknown, fail: unknown): unknown {
  const maker = speciesOf($workedOn("Promise", p)), it = asPlain(p);
  const next = capabilityOf(maker), handle = (f: unknown, value: unknown, otherwise: unknown): void => {
    if (typeof f !== "function") return void $call1(otherwise, undefined, value);
    let result: unknown;
    try {
      result = $call1(f, undefined, value);
    } catch (e) {
      return void $call1(next.reject, undefined, e);
    }
    $call1(next.resolve, undefined, result);
  };
  it.then(
    (value: unknown): void => handle(ok, value, next.resolve),
    (reason: unknown): void => handle(fail, reason, next.reject),
  );
  return next.promise;
}

function thenOf(p: unknown, ok: unknown, fail: unknown, isThis: boolean = false): unknown {
  if (p == null) throw new TypeError($unknownMessage());
  const then = p.then;
  if (typeof then !== "function") throw new TypeError(isThis ? "|this|.then is not a function" : $unknownMessage());
  return $callAll(then, p, [ok, fail]);
}

function resolvedBy(maker: unknown, value: unknown): unknown {
  if ($asMade(value, (it): boolean => $isPromise(it)) && value.constructor === maker) return value;
  const made = capabilityOf(maker);
  $call1(made.resolve, undefined, value);
  return made.promise;
}

function afterwards(p: unknown, f: unknown): unknown {
  if (p === null || (typeof p !== "object" && typeof p !== "function")) throw new TypeError("|this| is not an object");
  const maker = speciesOf(p);
  if (typeof f !== "function") return thenOf(p, f, f, true);
  const next = (go: unknown): unknown => {
    const waited = resolvedBy(maker, $call0(f, undefined));
    return $callAll(waited.then, waited, [go]);
  };
  return thenOf(
    p,
    (value?: unknown): unknown => next((): unknown => value),
    (reason?: unknown): unknown =>
      next((): unknown => {
        throw reason;
      }),
  );
}

export function $onHeir(name: string, p: unknown, all: List): unknown {
  return name === "then" ? then(p, all.at(0), all.at(1)) : name === "catch" ? thenOf(p, undefined, all.at(0), true) : afterwards(p, all.at(0));
}

function outcome(status: string, key: string, value: unknown): unknown {
  const made: $Shared<$Record<unknown>> = new $Record<unknown>(2);
  made.$define("status", status);
  made.$define(key, value);
  return made;
}

function together(maker: unknown, name: string, items: unknown): unknown {
  const made = capabilityOf(maker), values: List = [];
  let left = 1;
  const done = (): void => void (--left === 0 && (name === "any" ? $call1(made.reject, undefined, $allRejected(values)) : $call1(made.resolve, undefined, values)));
  try {
    const resolve = maker.resolve;
    if (typeof resolve !== "function") throw new TypeError($unknownMessage());
    for (const item of items) {
      const next = $call1(resolve, maker, item), at = values.length;
      let isCalled = false;
      const keep = (value: unknown): void => {
        if (isCalled) return;
        isCalled = true;
        values[at] = value;
        done();
      };
      if (name === "race") {
        thenOf(next, made.resolve, made.reject);
        continue;
      }
      values.push(undefined);
      left++;
      if (name === "all") thenOf(next, (value?: unknown): unknown => keep(value), made.reject);
      else if (name === "any") thenOf(next, made.resolve, (reason?: unknown): unknown => keep(reason));
      else thenOf(next, (value?: unknown): unknown => keep(outcome("fulfilled", "value", value)), (reason?: unknown): unknown => keep(outcome("rejected", "reason", reason)));
    }
    if (name !== "race") done();
  } catch (e) {
    $call1(made.reject, undefined, e);
  }
  return made.promise;
}

/** `maker[name](...all)` */
export function $$promiseBy(maker: unknown, name: string, all: List): unknown {
  if (maker === null || (typeof maker !== "object" && typeof maker !== "function")) throw new TypeError($unknownMessage());
  if (name === "resolve") return resolvedBy(maker, all.at(0));
  if (name !== "reject" && name !== "withResolvers" && name !== "try") return together(maker, name, all.at(0));
  const made = capabilityOf(maker);
  if (name === "reject") $call1(made.reject, undefined, all.at(0));
  if (name === "try") {
    try {
      $call1(made.resolve, undefined, $callAll(all.at(0), undefined, all.slice(1)));
    } catch (e) {
      $call1(made.reject, undefined, e);
    }
  }
  if (name !== "withResolvers") return made.promise;
  const three: $Shared<$Record<unknown>> = new $Record<unknown>(3);
  three.$define("resolve", made.resolve);
  three.$define("reject", made.reject);
  three.$define("promise", made.promise);
  return three;
}
