export type ErrorOptions = $Placed<{ cause?: unknown }>;

declare function $isMarkedFrozen(x);

export class Error {
  name: string;
  message: string;
  cause: unknown = undefined;
  private $stack: string | undefined = undefined;
  $hasCause = false;
  private $more: $Shared<$Record<unknown>> | null = null;
  /** How many fields of the program's classes it has by now */
  $built: i32 = 0;
  /** When it has got a key that is no such field: `$built` then, times 2 ** 20, and a count. 0 if it has not, negative if loops skip it. */
  private $nameAt: int = 0;
  private $messageAt: int = 0;
  private $causeAt: int = 0;
  private $addedAt: $Shared<$Record<int>> | null = null;
  private $count: i32 = 1;
  private $isNameFixed = false;
  private $nameStays = false;

  constructor(message?: string, options?) {
    $laxity();
    this.name = this.$kind();
    this.message = message ?? "";
    if (message !== undefined) this.$messageAt = -this.$now();
    if (options === undefined || !("cause" in options)) return;
    this.cause = options.cause;
    this.$hasCause = true;
    this.$causeAt = -this.$now();
  }

  private $now(): int {
    check(this.$count < 2 ** 20 - 1);
    return this.$built * 2 ** 20 + ++this.$count;
  }

  /** `key` is about to be assigned, or else defined as a field. */
  $gets(key: string, isDefined: boolean): void {
    const old = this.$timeOf(key), at = old === 0 ? this.$now() : isDefined ? Math.abs(old) : old;
    if (key === "name" && this.$isNameFixed) isDefined ? (check(!this.$nameStays), (this.$isNameFixed = false)) : $isReadonly();
    if (key === "name") this.$nameAt = at;
    else if (key === "message") this.$messageAt = at;
    else this.$causeAt = at;
  }

  $timeOf(key: string): int {
    return key === "name" ? this.$nameAt : key === "message" ? this.$messageAt : key === "cause" ? this.$causeAt : !this.$hasAdded(key) ? 0 : (this.$addedAt?.$own(key) ?? 1);
  }

  /** In order */
  $lateKeys(): string[] {
    const all = ["name", "message", "cause"].filter(key => this.$timeOf(key) > 0);
    if ($addsToErrors() && this.$more !== null) all.push(...this.$more.$keys());
    all.sort((a, b) => this.$timeOf(a) - this.$timeOf(b));
    return all;
  }

  /** Those from `next` on that come before the field with the number `count`. Returns how far it has got. */
  $eachLate(late: string[], next: int, count: int, visit): int {
    for (; next < late.length && this.$timeOf(late[next]) < Math.max(2, (count + 1) * 2 ** 20); next++) {
      const key = late[next];
      if (key === "name" || key === "message") visit(key, key === "name" ? this.name : this.message);
      else if ($addsToErrors() || $mentions("cause")) visit(key, key === "cause" ? this.cause : this.$added(key));
    }
    return next;
  }

  /** The places are not known. */
  get stack(): string | undefined {
    return (this.$stack ??= this.$head() + "\n    at <anonymous>");
  }

  set stack(text: string | undefined) {
    check(!$isMarkedFrozen(this));
    this.$stack = text;
  }

  $added(name: string): unknown {
    if ($addsToErrors() && $isUntyped()) return this.$hasAdded(name) ? this.$more!.$ownFor(name, this) : undefined;
    return $addsToErrors() ? this.$more?.$own(name) : undefined;
  }

  $addedBy<K>(key: K): unknown {
    if ($isUntyped() && typeof key === "symbol") return this.$hasAdded(key) ? this.$more!.$ownFor(key, this) : undefined;
    $mustNotBeInherited($keyText(key));
    return this.$added($keyText(key));
  }

  $add<K>(key: K, value: Own<unknown>): void {
    if ($isUntyped()) this.$room(key).$setFor(key, value, this);
    else this.$room(key).$set(key, value);
  }

  $room<K>(key: K): $Shared<$Record<unknown>> {
    const name = typeof key === "symbol" ? "0" : $keyText(key), isIndex = $str(Number(name) >>> 0) === name && name !== "4294967295";
    if (!isIndex && !this.$hasAdded(key)) (this.$addedAt ??= new $Record<int>()).$set(name, this.$now());
    return (this.$more ??= new $Record<unknown>());
  }

  $remove(name: string): boolean {
    this.$more?.$delete(name);
    return true;
  }

  $hasAdded<K>(key: K): boolean {
    return $addsToErrors() && this.$more?.$hasOwn(key) === true;
  }

  $eachAdded(visit): void {
    if ($addsToErrors() && $isUntyped()) for (const key of this.$more?.$keys() ?? []) visit(key, this.$added(key));
    else if ($addsToErrors()) this.$more?.$each(visit);
  }

  $rename(name: string, says: string): void {
    check(!this.$nameStays && !$isMarkedFrozen(this));
    this.$nameStays = this.$nameAt === 0 && !says.includes("configurable");
    this.$isNameFixed ||= this.$nameAt === 0 || says.includes("writable");
    if (this.$nameAt === 0) this.$nameAt = -this.$now();
    else if (says.includes("enumerable")) this.$nameAt = -Math.abs(this.$nameAt);
    this.name = name;
  }

  static captureStackTrace(target, above?): void {}

  $nameIt(name: string): void {
    this.name = name;
  }

  $nameFirst(name: string): void {
    this.name = name;
    this.$nameAt = 1;
  }

  static isError<T>(x: T): boolean {
    return $asMade(x, (it): boolean => $kindOf(it) === $Kind.Error && $classNameOf(it) !== "DOMException");
  }

  $kind(): string {
    return "Error";
  }

  $head(): string {
    return this.message === "" || this.name === "" ? this.name + this.message : this.name + ": " + this.message;
  }

  toString(): string {
    return this.message === "" || this.name === "" ? this.name + this.message : this.name + ": " + this.message;
  }
}

export abstract class SystemError$more {
  $isNameless(): void {}

  get fd(): undefined {
    check(this.path !== undefined);
    return undefined;
  }

  $lacks<K>(key: K): boolean {
    return (key === "path" && this.path === undefined) || (key === "dest" && this.dest === undefined) || (key === "fd" && this.path !== undefined);
  }

  $eachOwn(visit): void {
    check(this.path !== undefined);
    visit("code", this.code);
    visit("path", this.path);
    if (this.dest !== undefined) visit("dest", this.dest);
    visit("syscall", this.syscall);
    visit("errno", this.errno);
  }
}

export class TypeError extends Error {
  $kind(): string {
    return "TypeError";
  }
}

export class RangeError extends Error {
  $kind(): string {
    return "RangeError";
  }
}

export class SyntaxError extends Error {
  $kind(): string {
    return "SyntaxError";
  }
}

export class SuppressedError extends Error {
  constructor(
    public error: unknown,
    public suppressed: unknown,
    message?: string,
  ) {
    super(message);
  }

  $kind(): string {
    return "SuppressedError";
  }
}

export class AggregateError extends Error {
  errors: Gc<unknown[]>;

  constructor(errors: Each<unknown>, message?: string, options?) {
    super(message, options);
    this.errors = [...errors];
  }

  $start(errors: unknown, message: unknown, options: unknown): void {
    this.errors = [...errors];
    super.$start(message, options, undefined);
  }

  $kind(): string {
    return "AggregateError";
  }
}

export class ReferenceError extends Error {
  $kind(): string {
    return "ReferenceError";
  }
}

export function $notYet(name: string): never {
  throw new ReferenceError(name === "" ? $unknownMessage() : "Cannot access '" + name + "' before initialization.");
}

export class EvalError extends Error {
  $kind(): string {
    return "EvalError";
  }
}

export class URIError extends Error {
  $kind(): string {
    return "URIError";
  }
}

export function $allRejected(reasons: unknown[]): AggregateError {
  return new AggregateError(reasons, undefined, { cause: undefined });
}
