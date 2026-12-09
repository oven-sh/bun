import { AssertionError } from "./assertion-error.ts";
import { $CodedTypeError, $described, $mustBe } from "./coded.ts";
import { $inspected, $Inspector } from "./inspecting.ts";
import { $isDeeplyEqual } from "./sameness.ts";

export { AssertionError };
export * as strict from "./node-assert-strict.ts";
export type AssertPredicate = unknown;

function failWith(actual: unknown, expected: unknown, operator: string, message: unknown): never {
  throw message instanceof Error ? message : new AssertionError({ actual, expected, operator, message });
}

function failSaying(actual: unknown, expected: unknown, operator: string, message: unknown, otherwise: () => string): never {
  const e = new AssertionError({ actual, expected, operator, message: message || otherwise() });
  e.generatedMessage = !message;
  throw e;
}

function isFalsy(value: unknown, message: unknown): never {
  if (message instanceof Error) throw message;
  const e = new AssertionError({ actual: value, expected: true, operator: "==", message });
  e.generatedMessage = message == null;
  throw e;
}

export function ok<T>(value: Own<T>, message?: unknown): void {
  $asMade(value, it => {
    if ($kindOf(it) === $Kind.Primitive && !it) isFalsy(it, message);
  });
}

export { ok as $call };

function isNaNTwice(a: unknown, b: unknown): boolean {
  return typeof a === "number" && typeof b === "number" && a !== a && b !== b;
}

function isSame(a: unknown, b: unknown): boolean {
  return typeof a === "number" && typeof b === "number" ? Object.is(a, b) : $sameOfAny(a, b);
}

export function equal(actual: Own<unknown>, expected: Own<unknown>, message?: unknown): void {
  if (!$looselyEquals(actual, expected) && !isNaNTwice(actual, expected)) failWith(actual, expected, "==", message);
}

export function notEqual(actual: Own<unknown>, expected: Own<unknown>, message?: unknown): void {
  if ($looselyEquals(actual, expected) || isNaNTwice(actual, expected)) failWith(actual, expected, "!=", message);
}

export function strictEqual(actual: Own<unknown>, expected: Own<unknown>, message?: unknown): void {
  if (!isSame(actual, expected)) failWith(actual, expected, "strictEqual", message);
}

export function notStrictEqual(actual: Own<unknown>, expected: Own<unknown>, message?: unknown): void {
  if (isSame(actual, expected)) failWith(actual, expected, "notStrictEqual", message);
}

function isAlike(a: unknown, b: unknown, isStrict: boolean): boolean {
  return $isDeeplyEqual(a, b, isStrict);
}

export function deepEqual(actual: Own<unknown>, expected: Own<unknown>, message?: unknown): void {
  if (!isAlike(actual, expected, false)) failWith(actual, expected, "deepEqual", message);
}

export function notDeepEqual(actual: Own<unknown>, expected: Own<unknown>, message?: unknown): void {
  if (isAlike(actual, expected, false)) failWith(actual, expected, "notDeepEqual", message);
}

export function deepStrictEqual(actual: Own<unknown>, expected: Own<unknown>, message?: unknown): void {
  if (!isAlike(actual, expected, true)) failWith(actual, expected, "deepStrictEqual", message);
}

export function notDeepStrictEqual(actual: Own<unknown>, expected: Own<unknown>, message?: unknown): void {
  if (isAlike(actual, expected, true)) failWith(actual, expected, "notDeepStrictEqual", message);
}

export function fail(message?: unknown, expected?: unknown): never {
  check(expected === undefined);
  if (message instanceof Error) throw message;
  const e = new AssertionError({ operator: "fail", message: message ?? "Failed" });
  e.generatedMessage = !message;
  throw e;
}

function member(of: unknown, key: string): unknown {
  return $hasKey(of, key) ? of[key] : undefined;
}

function isObject(x: unknown): boolean {
  return x !== null && $typeof(x) === "object";
}

export function ifError(value: Own<unknown>): void {
  if (value === null || value === undefined) return;
  const text = isObject(value) ? member(value, "message") : undefined;
  const e = new AssertionError({ actual: value, expected: null, operator: "ifError", message: "ifError got unwanted exception: " + (typeof text !== "string" ? $inspected(value) : text || $nameOfClass(value)) });
  throw e;
}

function unmatched(pattern: string, text: string): string {
  return "The input did not match the regular expression " + pattern + ". Input:\n\n" + $inspected(text) + "\n";
}

function mustMatch<R>(text: unknown, pattern: R, message: unknown, isWanted: boolean): void {
  if (typeof text === "string" && pattern.test(text) === isWanted) return;
  if (message instanceof Error) throw message;
  failSaying(text, pattern, isWanted ? "match" : "doesNotMatch", message, () => {
    if (typeof text !== "string") return 'The "string" argument must be of type string. Received type ' + $typeof(text) + " (" + $inspected(text) + ")";
    return isWanted ? unmatched(pattern.toString(), text) : "The input was expected to not match the regular expression " + pattern.toString() + ". Input:\n\n" + $inspected(text) + "\n";
  });
}

export function match<R>(text: unknown, pattern: R, message?: unknown): void {
  mustMatch(text, pattern, message, true);
}

export function doesNotMatch<R>(text: unknown, pattern: R, message?: unknown): void {
  mustMatch(text, pattern, message, false);
}

class Thrown {
  constructor(readonly value: unknown) {}
}

function called<A>(f, ...args: A) {
  return $calledLoosely(f, args, $unknowable);
}

function thrownBy(run): Thrown | null {
  if ($isDynamic(run) && typeof run !== "function") $mustBe("fn", "of type function", run);
  try {
    called(run);
  } catch (e) {
    return new Thrown(e);
  }
  return null;
}

class Comparison {
  readonly $all = new $Record<unknown>();

  $inspected(p, level: int): string {
    return p.object(this.$all, "Comparison", level);
  }
}

function isMetBy(wanted: unknown, found: unknown): boolean {
  return typeof found === "string" && $asMade(wanted, (it): boolean => $kindOf(it) === $Kind.OfLibrary && "$pattern" in it && it.test(found));
}

function mustHave(thrown: unknown, expected: unknown, operator: string, message: unknown): void {
  const keys = Object.keys(expected);
  if (!isObject(thrown)) failSaying(thrown, expected, operator, message, () => new AssertionError({ actual: thrown, expected, operator: "deepStrictEqual" }).message);
  if (expected instanceof Error) keys.push("name", "message");
  else if (keys.length === 0) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The argument 'error' may not be an empty object. Received " + $inspected(expected));
  const has = (key: string): boolean => $hasKey(thrown, key) && (isMetBy(member(expected, key), member(thrown, key)) || isAlike(member(thrown, key), member(expected, key), true));
  if (keys.every(has)) return;
  failSaying(thrown, expected, operator, message, () => {
    const a = new Comparison(), b = new Comparison();
    for (const key of keys) {
      if ($hasKey(thrown, key)) a.$all.$set(key, member(thrown, key));
      b.$all.$set(key, $hasKey(thrown, key) && isMetBy(member(expected, key), member(thrown, key)) ? member(thrown, key) : member(expected, key));
    }
    return new AssertionError({ actual: a, expected: b, operator: "deepStrictEqual" }).message;
  });
}

function isNoInstance(thrown: unknown, name: string): string {
  const head = 'The error is expected to be an instance of "' + name + '". Received "', p = new $Inspector();
  p.depth = -1;
  return thrown instanceof Error ? head + thrown.name + '"' + (thrown.message === "" ? "" : "\n\nError message:\n\n" + thrown.message) : head + p.value(thrown) + '"';
}

function isNotTrue(thrown: unknown, name: string, said: unknown): string {
  const head = "The " + (name === "" ? "" : '"' + name + '" ') + 'validation function is expected to return "true". Received ' + $inspected(said);
  return thrown instanceof Error ? head + "\n\nCaught error:\n\n" + thrown.toString() : head;
}

function isAmbiguous(what: string, text: string): never {
  throw new $CodedTypeError("ERR_AMBIGUOUS_ARGUMENT", 'The "error/message" argument is ambiguous. The ' + what + ' "' + text + '" is identical to the message.');
}

function isMissing(operator: string, expected: unknown, name: unknown, message: unknown): never {
  const what = operator === "throws" ? "exception" : "rejection", text = "Missing expected " + what + (name ? " (" + $textOf(name) + ")" : "") + (message ? ": " + $textOf(message) : ".");
  throw new AssertionError({ expected, operator, message: text });
}

declare function $isClass(x): boolean;
/** `E` if it is one of errors, else `C`, and its name */
declare function $aboutClass(c): string;

/** A class cannot be where anything may be. */
const inPlaceOfClass: unknown = (): void => check(false);

function expectInstance(operator: string, thrown: Thrown | null, expected, message: unknown): void {
  if (thrown === null) isMissing(operator, inPlaceOfClass, $aboutClass(expected).slice(1), message);
  if (thrown.value instanceof expected) return;
  if (!$aboutClass(expected).startsWith("E")) throw new TypeError("Cannot call a class constructor " + $aboutClass(expected).slice(1) + " without |new|");
  failSaying(thrown.value, inPlaceOfClass, operator, message, () => isNoInstance(thrown.value, $aboutClass(expected).slice(1)));
}

function expect(operator: string, thrown: Thrown | null, expected, message: unknown): void {
  if ($isClass(expected)) return expectInstance(operator, thrown, expected, message);
  $asMade(expected, it => {
    if ($isClass(it)) {
      expectInstance(operator, thrown, it, message);
    } else if (typeof it === "string") {
      check(message === undefined);
      if (thrown === null) isMissing(operator, undefined, undefined, it);
      if (isObject(thrown.value) ? member(thrown.value, "message") === it : thrown.value === it) isAmbiguous(isObject(thrown.value) ? "error message" : "error", it);
    } else if (it === undefined || it === null) {
      if (thrown === null) isMissing(operator, it, undefined, message);
    } else if ($kindOf(it) === $Kind.Primitive) {
      $mustBe("error", "of type function or an instance of Error, RegExp, or Object", it);
    } else if ($kindOf(it) === $Kind.Function && $isUntyped() && $openIn(it) !== null) {
      if (thrown === null) isMissing(operator, it, $openIn(it)!.name, message);
      if ($instanceOf(thrown.value, it)) return;
      if ($openIn(it)!.shell === null) called(it, thrown.value), check(false);
      failSaying(thrown.value, it, operator, message, () => isNoInstance(thrown.value, $openIn(it)!.name));
    } else if ($kindOf(it) === $Kind.Function) {
      if (thrown === null) isMissing(operator, it, $nameOfMade(it), message);
      const said = $asMade(it, held => called(typeof held === "function" ? held : held.f, thrown.value));
      if (said !== true) failSaying(thrown.value, it, operator, message, () => isNotTrue(thrown.value, $nameOfMade(it), said));
    } else if ($kindOf(it) === $Kind.OfLibrary && "$pattern" in it) {
      if (thrown === null) isMissing(operator, it, undefined, message);
      const text = $textOf(thrown.value);
      if (!it.test(text)) failSaying(thrown.value, it, operator, message, () => unmatched(it.toString(), text));
    } else {
      if (thrown === null) isMissing(operator, it, member(it, "name"), message);
      mustHave(thrown.value, it, operator, message);
    }
  });
}

function isUnwanted(operator: string, thrown: unknown, expected: unknown, message: unknown): never {
  const what = operator === "doesNotThrow" ? "exception" : "rejection", text = isObject(thrown) ? member(thrown, "message") : thrown && undefined;
  throw new AssertionError({ actual: thrown, expected, operator, message: "Got unwanted " + what + (message ? ": " + $textOf(message) : ".") + '\nActual message: "' + $textOf(text) + '"' });
}

function expectNoInstance(operator: string, thrown: Thrown, expected, message: unknown): never {
  if (thrown.value instanceof expected) isUnwanted(operator, thrown.value, inPlaceOfClass, message);
  check($aboutClass(expected).startsWith("E"));
  throw thrown.value;
}

function expectNone(operator: string, thrown: Thrown | null, expected, message: unknown): void {
  if (thrown === null) return;
  if ($isClass(expected)) expectNoInstance(operator, thrown, expected, message);
  $asMade(expected, it => {
    if ($isClass(it)) expectNoInstance(operator, thrown, it, message);
    if (typeof it === "string") isUnwanted(operator, thrown.value, undefined, it);
    if (it === undefined || it === null) isUnwanted(operator, thrown.value, it, message);
    if ($kindOf(it) !== $Kind.Function && !("$pattern" in it)) $mustBe("expected", "of type function or an instance of RegExp", it);
    const isMeant = $kindOf(it) === $Kind.Function && $isUntyped() && $openIn(it) !== null ? $instanceOf(thrown.value, it) : $kindOf(it) !== $Kind.Function ? it.test($textOf(thrown.value)) : $asMade(it, (held): boolean => called(typeof held === "function" ? held : held.f, thrown.value) === true);
    if (isMeant) isUnwanted(operator, thrown.value, it, message);
    throw thrown.value;
  });
}

export function throws<E>(run, expected?: Own<E>, message?: unknown): void {
  expect("throws", thrownBy(run), expected, message);
}

export function doesNotThrow<E>(run, expected?: Own<E>, message?: unknown): void {
  expectNone("doesNotThrow", thrownBy(run), expected, message);
}

function isPromised<T>(x: T): boolean {
  return $asMade(x, (it): boolean => $isPromise(it) || ($kindOf(it) === $Kind.Record && typeof it.$get("then") === "function" && typeof it.$get("catch") === "function"));
}

function promiseFrom<T>(given: T) {
  if (typeof given !== "function") return given;
  const made = called(given);
  if (!isPromised(made)) throw new $CodedTypeError("ERR_INVALID_RETURN_VALUE", 'Expected instance of Promise to be returned from the "promiseFn" function but got ' + $described(made) + ".");
  return made;
}

async function rejectionOf<T>(given: Own<T>): Promise<Thrown | null> {
  const promise = promiseFrom(given);
  if (!isPromised(promise)) $mustBe("promiseFn", "of type function or an instance of Promise", promise);
  try {
    await promise;
  } catch (e) {
    return new Thrown(e);
  }
  return null;
}

export async function rejects<T, E>(given: Own<T>, expected?: Own<E>, message?: unknown): Promise<void> {
  expect("rejects", await rejectionOf(given), expected, message);
}

export async function doesNotReject<T, E>(given: Own<T>, expected?: Own<E>, message?: unknown): Promise<void> {
  expectNone("doesNotReject", await rejectionOf(given), expected, message);
}
