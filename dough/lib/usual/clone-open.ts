// For programs without types
import { DOMException } from "./abort.ts";

function refuse(): never {
  throw new DOMException("The object can not be cloned.", "DataCloneError");
}

function errorCalled(name: unknown, message: string | undefined): Error {
  if (name === "TypeError") return new TypeError(message);
  if (name === "RangeError") return new RangeError(message);
  if (name === "SyntaxError") return new SyntaxError(message);
  if (name === "ReferenceError") return new ReferenceError(message);
  return name === "EvalError" ? new EvalError(message) : name === "URIError" ? new URIError(message) : new Error(message);
}

class Cloner {
  private readonly met = new Map<unknown, unknown>();
  private level: int = 0;

  private noted(x: unknown, made: unknown): unknown {
    this.met.set(x, made);
    return made;
  }

  private filled(x: unknown, made: unknown): unknown {
    for (const key of Object.keys(x)) if (Object.hasOwn(x, key)) made[key] = this.copy(x[key]);
    return made;
  }

  private list(x: unknown, length: int): unknown {
    const made: $Shared<unknown[]> = [];
    this.met.set(x, made);
    for (const key of Object.keys(x)) $vague(made)[key] = this.copy(x[key]);
    $vague(made).length = length;
    return made;
  }

  private error(x: unknown): unknown {
    const made = errorCalled(x.name, !$isOpened() || Object.hasOwn(x, "message") ? $textOf(x.message) : undefined);
    made.stack = $textOf(x.stack);
    return this.noted(x, made);
  }

  private record(x: unknown): unknown {
    const made: $Shared<$Record<unknown>> = new $Record<unknown>();
    this.met.set(x, made);
    for (const key of Object.keys(x)) if (Object.hasOwn(x, key)) made.$define(key, this.copy(x[key]));
    return made;
  }

  private entries(x: unknown, all: Each<unknown>, isMap: boolean): unknown {
    const map: $Shared<Map<unknown, unknown>> = new Map<unknown, unknown>(), set: $Shared<Set<unknown>> = new Set<unknown>(), made = isMap ? this.noted(x, map) : this.noted(x, set);
    for (const it of [...all]) isMap ? map.set(this.copy(it[0]), this.copy(it[1])) : set.add(this.copy(it));
    return this.filled(x, made);
  }

  copy(x: unknown): unknown {
    if (typeof x === "symbol" || $typeof(x) === "function") refuse();
    if (typeof x !== "object" || x === null) return x;
    if (this.met.has(x)) return this.met.get(x);
    $nested(this.level++, 39990);
    const made = this.anew(x);
    this.level--;
    return made;
  }

  private anew(x: unknown): unknown {
    return $asMade(x, (it): unknown => {
      if ($hasMember(it, "$cloned")) return this.noted(x, it.$cloned());
      if ($hasMember(it, "$copiedBy")) return this.noted(x, it.$copiedBy((whole: unknown): unknown => this.copy(whole)));
      if ($hasMember(it, "$shape") && it.$inside !== undefined) return this.noted(x, $$wrapped(this.copy(it.$inside)));
      if ($hasMember(it, "$shape")) check(!it.$standsInLibrary);
      if ($kindOf(it) === $Kind.Typed) return this.noted(x, $vague(it).slice());
      if ($kindOf(it) === $Kind.List) return this.list(x, it.length);
      if ($kindOf(it) === $Kind.Error) return this.error(x);
      if ($kindOf(it) === $Kind.Map || $kindOf(it) === $Kind.Set) return this.entries(x, $itemsIn(it, 0), $kindOf(it) === $Kind.Map);
      if ($kindOf(it) === $Kind.Record || $kindOf(it) === $Kind.Instance || $kindOf(it) === $Kind.Object) return this.record(x);
      refuse();
    });
  }
}

export function $clonedOpenly(x: unknown, options: unknown): unknown {
  if (options != null && typeof options !== "object") throw new TypeError("Type error");
  const moved = options?.transfer, made = new Cloner().copy(x);
  if (moved === undefined) return made;
  for (const it of $itemsIn(moved, 0)) {
    if (typeof it !== "object" || $$tagOf(it) === "[object Object]") refuse();
    check($mentions("detaches()") && $$tagOf(it) === "[object ArrayBuffer]");
    if ($mentions("detaches()")) (it as ArrayBuffer).$detach();
  }
  return made;
}
