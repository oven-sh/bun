// What `unknown` values do is what they do in JavaScript. The numbers are those of `B` in compiler/ir.ts.

export declare function $global(name: string): unknown;

export function $typeof(x: unknown): string {
  return $H.typeOf(x);
}

export function $truthy<T>(x: T): boolean {
  if (typeof x === "boolean") return x;
  if (typeof x === "string") return x.length > 0;
  if (typeof x === "number") return x !== 0 && x === x;
  if ($sameType(x, u64(1)) || $sameType(x, i64(1))) return x !== 0n;
  return x != null && (!$isDynamic(x) || $H.isTruthy(x));
}

export function $strictEquals(a: unknown | Empty, b: unknown | Empty): boolean {
  if (typeof a === "number") return typeof b === "number" && a === b;
  if (typeof a === "string") return typeof b === "string" && a === b;
  return isSameWord(a, b) || (a !== EMPTY && b !== EMPTY && typeof a === "bigint" && $H.areSame(a, b));
}

export function $textOfAny(x: unknown): string {
  return typeof x === "string" ? x : $H.textOf(x);
}

export function $areAlike(a: unknown, b: unknown): boolean {
  return $H.areAlike(a, b);
}

export function $primitiveOfAny(x: unknown): unknown {
  return $H.primitiveOf(x);
}

export function summand(x: unknown): string {
  return joined("", x);
}

export function $numberOfAny(x: unknown): number {
  return typeof x === "bigint" ? ($global("Number")(x) as number) : toNumber(x);
}

export function toNumber(x: unknown): number {
  return typeof x === "number" ? x : $H.numberOf(x);
}

export function toNumeric(x: unknown): unknown {
  return typeof x === "bigint" ? x : toNumber(x);
}

export function stepped(x: unknown, isUp: boolean): unknown {
  return typeof x === "bigint" ? ($H.operate(isUp ? 0 : 1, x, $global("BigInt")(1))) : (x as number) + (isUp ? 1 : -1);
}

export function neg(x: unknown): unknown {
  return typeof x === "number" ? -x : $H.negate(x);
}

export function bitNot(x: unknown): unknown {
  return typeof x === "number" ? ~x : $H.complement(x);
}

export function get(x: unknown, key: unknown, at: u32): unknown {
  return $H.getAt(x, key, at);
}

export function set(x: unknown, key: unknown, value: unknown, at: u32): void {
  $H.setAt(x, key, value, at);
}

export function define(x: unknown, key: unknown, value: unknown): void {
  $H.defineAt(x as JSObject, key, value);
}

/** It is converted once. */
export function keyFor(x: unknown, key: unknown): unknown {
  return x != null && key !== null && (typeof key === "object" || typeof key === "function") ? $H.keyFor(key) : key;
}

export function present(x: unknown, at: u32): void {
  if (x == null) $H.getAt(x, "", at);
}

export function mustHaveItems(x: unknown, at: u32): void {
  $H.mustHaveItems(x, at);
}

export function has(key: unknown, x: unknown): boolean {
  return $H.has(key, x);
}

export function op0(a: unknown, b: unknown): unknown {
  return typeof a === "number" && typeof b === "number" ? a + b : $H.operate(0, a, b);
}

export function op1(a: unknown, b: unknown): unknown {
  return typeof a === "number" && typeof b === "number" ? a - b : $H.operate(1, a, b);
}

export function op2(a: unknown, b: unknown): unknown {
  return typeof a === "number" && typeof b === "number" ? a * b : $H.operate(2, a, b);
}

export function op3(a: unknown, b: unknown): unknown {
  return typeof a === "number" && typeof b === "number" ? a / b : $H.operate(3, a, b);
}

export function op4(a: unknown, b: unknown): unknown {
  return typeof a === "number" && typeof b === "number" ? a % b : $H.operate(4, a, b);
}

export function op5(a: unknown, b: unknown): unknown {
  return typeof a === "number" && typeof b === "number" ? a ** b : $H.operate(5, a, b);
}

export function op6(a: unknown, b: unknown): unknown {
  return typeof a === "number" && typeof b === "number" ? a & b : $H.operate(9, a, b);
}

export function op7(a: unknown, b: unknown): unknown {
  return typeof a === "number" && typeof b === "number" ? a | b : $H.operate(10, a, b);
}

export function op8(a: unknown, b: unknown): unknown {
  return typeof a === "number" && typeof b === "number" ? a ^ b : $H.operate(11, a, b);
}

export function op9(a: unknown, b: unknown): unknown {
  return typeof a === "number" && typeof b === "number" ? a << b : $H.operate(6, a, b);
}

export function op10(a: unknown, b: unknown): unknown {
  return typeof a === "number" && typeof b === "number" ? a >> b : $H.operate(7, a, b);
}

export function op11(a: unknown, b: unknown): unknown {
  return typeof a === "number" && typeof b === "number" ? a >>> b : $H.operate(8, a, b);
}

// One of them is a number, and so is the result.

export function number1(a, b): number {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a - b : ($H.operate(1, a, b) as number);
}

export function number2(a, b): number {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a * b : ($H.operate(2, a, b) as number);
}

export function number3(a, b): number {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a / b : ($H.operate(3, a, b) as number);
}

export function number4(a, b): number {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a % b : ($H.operate(4, a, b) as number);
}

export function number5(a, b): number {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a ** b : ($H.operate(5, a, b) as number);
}

export function number6(a, b): number {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a & b : ($H.operate(9, a, b) as number);
}

export function number7(a, b): number {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a | b : ($H.operate(10, a, b) as number);
}

export function number8(a, b): number {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a ^ b : ($H.operate(11, a, b) as number);
}

export function number9(a, b): number {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a << b : ($H.operate(6, a, b) as number);
}

export function number10(a, b): number {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a >> b : ($H.operate(7, a, b) as number);
}

export function number11(a, b): number {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a >>> b : ($H.operate(8, a, b) as number);
}

/** One of them is a string. */
export function joined(a, b): string {
  return typeof a === "string" && typeof b === "string" ? a + b : ($H.operate(0, a, b) as string);
}

export function op17(a, b): boolean {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a < b : $H.compare(a, b) < 0;
}

export function op18(a, b): boolean {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a <= b : $H.compare(a, b) <= 0;
}

export function op19(a, b): boolean {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a > b : $H.compare(a, b) > 0;
}

export function op20(a, b): boolean {
  "use inline";
  return typeof a === "number" && typeof b === "number" ? a >= b : $H.compare(a, b) >= 0;
}
