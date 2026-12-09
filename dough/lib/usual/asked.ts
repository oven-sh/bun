// Node looks at the type of what is given for a parameter whose name begins with `$` here, and calls it by the rest of the name.
import { $CodedTypeError, $isOutOfRange, $mustBe } from "./coded.ts";

export function $numberAsked(x: unknown, name: string): unknown {
  "use inline";
  return typeof x === "number" ? x : $mustBe(name, "of type number", x);
}

function isNotWhole(x: unknown, name: string): never {
  check(typeof x !== "number" || Math.floor(x) !== x);
  return typeof x === "number" ? $isOutOfRange(name, "an integer", x) : $mustBe(name, "of type number", x);
}

export function $wholeAsked(x: unknown, name: string): unknown {
  "use inline";
  return typeof x === "number" && Number.isInteger(x) ? x : isNotWhole(x, name);
}

export function $textAsked(x: unknown, name: string): unknown {
  "use inline";
  return typeof x === "string" ? x : $mustBe(name, "of type string", x);
}

export function $bigAsked(x: unknown, name: string): unknown {
  return typeof x === "bigint" ? x : $mustBe(name, "of type bigint", x);
}

export function $bytesAsked(x: unknown, name: string): unknown {
  return x instanceof Uint8Array ? x : $mustBe(name, "an instance of Buffer or Uint8Array", x);
}

export function $isListGiven(x: unknown): boolean {
  return $asMade(x, (it): boolean => $kindOf(it) === $Kind.List, "List", (): boolean => false);
}

export function $pathAsked(x: unknown, name: string): unknown {
  if (typeof x === "string") return x;
  throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", 'The "' + name + '" property must be of type string, got ' + ($isListGiven(x) ? "array" : typeof x));
}

export function $pushAsked(to: string[], x: unknown, name: string): void {
  to.push($pathAsked(x, name + "[" + to.length + "]") as string);
}

export function $spreadAsked(to: string[], all: Each<unknown>, name: string): void {
  for (const x of all) $pushAsked(to, x, name);
}
