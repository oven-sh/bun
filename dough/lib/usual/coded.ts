// The errors of Node, which inherit their code
import { $Inspector } from "./inspecting.ts";

function textOf(e: Error, code: string): string {
  return e.name + " [" + code + "]: " + e.message;
}

export class $CodedError extends Error {
  constructor(
    public code: string,
    message: string,
    options?,
  ) {
    super(message, options);
  }

  $isNameless(): void {}

  toString(): string {
    return textOf(this, this.code);
  }
}

export class $CodedTypeError extends TypeError {
  constructor(
    public code: string,
    message: string,
    options?,
  ) {
    super(message, options);
  }

  $isNameless(): void {}

  toString(): string {
    return textOf(this, this.code);
  }
}

export class $CodedRangeError extends RangeError {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }

  $isNameless(): void {}

  toString(): string {
    return textOf(this, this.code);
  }
}

export class $AbortError extends $CodedError {
  constructor(cause: unknown) {
    super("ABORT_ERR", "The operation was aborted", { cause });
  }

  $kind(): string {
    return "AbortError";
  }
}

function quoted(s: string): string {
  return s.includes("'") ? '"' + s.$$replaceAll('"', '\\"') + '"' : "'" + s + "'";
}

export function $described<T>(x: T): string {
  return $asMade(x, (it): string => {
    if (it === null || it === undefined) return $str(it);
    if (typeof it === "string") return "type string (" + quoted(it.length > 28 ? it.slice(0, 25) + "..." : it) + ")";
    if ($kindOf(it) === $Kind.Primitive) return "type " + typeof it + " (" + $stringOf(it) + (typeof it === "bigint" ? "n)" : ")");
    if ($kindOf(it) === $Kind.Function) return "function " + $nameOfMade(it);
    if ($kindOf(it) === $Kind.Record && $hasMember(it, "$shape")) return it.$get("constructor") ? "an instance of " + $textOf(it.$get("constructor").name) : (check(it.$allKeys().length === 0), "[Object: null prototype] {}");
    if ($kindOf(it) === $Kind.Record) check(!it.$isBare && !it.$hasOwn("constructor"));
    return "an instance of " + $nameOfClass(it);
  });
}

export function $mustBe<T>(name: string, wanted: string, x: T): never {
  throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", 'The "' + name + '" ' + (name.includes(".") ? "property" : "argument") + " must be " + wanted + ". Received " + $described(x));
}

export function $isOutOfRange(name: string, range: string, x: number): never {
  const p = new $Inspector();
  check(Math.abs(x) !== 2 ** 52 && (Math.abs(x) < 1e21 || Math.abs(x) === Infinity || x !== x));
  p.numericSeparator = Math.abs(x) > 4294967296 && Number.isInteger(x);
  throw new $CodedRangeError("ERR_OUT_OF_RANGE", 'The value of "' + name + '" is out of range. It must be ' + range + ". Received " + p.number(x));
}
