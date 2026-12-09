import { $Inspector } from "./inspecting.ts";
import { $isDeeplyEqual } from "./sameness.ts";
import { $warn } from "./warnings.ts";

const warned = new Set<string>();

export type { $InspectOptions as InspectOptions, $InspectOptions as InspectOptionsStylized, $InspectOptions as InspectContext } from "./inspecting.ts";
export { parseArgs } from "./parse-args.ts";
export { stripVTControlCharacters, styleText } from "./styles.ts";
export * as types from "./node-util-types.ts";

export function toUSVString(s: string): string {
  return s.isWellFormed() ? s : $decodeUtf8(new TextEncoder().encode(s));
}

export function deprecate<F>(f: Own<F>, message: string, code?: string): F {
  let hasWarned = false;
  return (...args) => {
    if (!hasWarned && !(code !== undefined && warned.has(code))) $warn("DeprecationWarning", message, code);
    hasWarned = true;
    if (code !== undefined) warned.add(code);
    return f(...args);
  };
}

export function inspect<T, O>(x: T, options?: O, depth?, colors?): string {
  const p = new $Inspector();
  if (depth !== undefined) p.depth = depth === null ? null : $numberOf(depth);
  if (colors !== undefined) p.colors = !!colors;
  if (typeof options === "boolean") p.showHidden = options;
  else p.set(options);
  return p.value(x);
}

export function isDeepStrictEqual<A, B>(a: A, b: B, skips?: unknown): boolean {
  return $isDeeplyEqual(a, b, true, !!skips);
}

function hasTextOfItsOwn<T>(it: T): boolean {
  if ($kindOf(it) === $Kind.Primitive || $kindOf(it) === $Kind.Function || $kindOf(it) === $Kind.Class || $kindOf(it) === $Kind.Typed) return true;
  if ($isUntyped() && ($methodAside(it, "toString") !== undefined || $methodAside(it, "@@toPrimitive") !== undefined)) return check(!$mentions("prototype")), true;
  if ($hasMember(it, "$shape") && it.$inside !== undefined) return check(!it.$hasOwn("toString") && !$mentions("Symbol")), false;
  if ($kindOf(it) === $Kind.Record && $hasMember(it, "$shape")) return $methodIn(it, "toString") !== undefined || $methodIn(it, "@@toPrimitive") !== undefined;
  if ($kindOf(it) === $Kind.Record) return check(!it.$hasOwn("toString")), false;
  if ($kindOf(it) === $Kind.OfLibrary) return "$comparedBy" in it;
  if ($kindOf(it) === $Kind.Error) return $hasMember(it, "$isNameless") || $hasMember(it, "$hasText") || ("," + $inheritedBy(it) + ",").includes(",toString,");
  if ($kindOf(it) !== $Kind.Object && $kindOf(it) !== $Kind.Instance) return false;
  return $hasMember(it, "toString") || $hasMember(it, "@@toPrimitive");
}

class Line<O> {
  private readonly out = new TextBuilder();
  /** The text whose `%s` and the like are being replaced, and how much of it has been written */
  private format = "";
  private done = 0;
  private isFirst = true;

  constructor(private readonly options: O) {}

  private inspector(): $Inspector {
    return new $Inspector().set(this.options);
  }

  /** The letter after the next `%`, or 0 once all has been written */
  private next(isUsedUp: boolean): u16 {
    const { format } = this;
    for (let i = format.indexOf("%", this.done); i >= 0 && i + 1 < format.length; i = format.indexOf("%", i + 1)) {
      const c = format.charCodeAt(++i);
      if (c !== 37 && (isUsedUp || !"sdifjoOc".includes(format[i]))) continue;
      this.out.addPart(format, this.done, c === 37 ? i : i - 1);
      this.done = i + 1;
      if (c !== 37) return c;
    }
    this.out.addPart(format, this.done, format.length);
    this.format = "";
    this.done = 0;
    return 0;
  }

  private number(x: number): string {
    const p = this.inspector();
    p.colors = false;
    return p.number(x);
  }

  private shallow<T>(x: T): string {
    const p = this.inspector();
    p.depth = 0;
    p.colors = false;
    p.compact = 3;
    return p.value(x);
  }

  private hidden<T>(x: T): string {
    const p = this.inspector();
    p.depth = 4;
    p.showHidden = true;
    return p.value(x);
  }

  private json<T>(x: T): string {
    try {
      return $json(x) ?? "undefined";
    } catch (e) {
      if (e instanceof TypeError && e.message.includes("cyclic")) return "[Circular]";
      throw e;
    }
  }

  private replaced<T>(c: u16, it: T): string {
    if (c === 106) return this.json(it);
    if (c === 79 || c === 111) return c === 79 ? this.inspector().value(it) : this.hidden(it);
    if (c === 99) return "";
    if (typeof it === "bigint" && c !== 102) return this.shallow(it);
    if (c === 115) return typeof it === "number" ? this.number(it) : hasTextOfItsOwn(it) ? $stringOf(it) : this.shallow(it);
    if (typeof it === "symbol") return "NaN";
    return this.number(c === 100 ? $numberOf(it) : c === 105 ? parseInt($textOf(it)) : parseFloat($textOf(it)));
  }

  put<T>(x: T, isAlone: boolean): void {
    const c = this.format === "" ? 0 : this.next(false);
    if (c !== 0) return this.out.add($asMade(x, (it): string => this.replaced(c, it)));
    if (!this.isFirst) this.out.addCode(32);
    if (typeof x !== "string") this.out.add(this.inspector().value(x));
    else if (this.isFirst && !isAlone) this.format = x;
    else this.out.add(x);
    this.isFirst = false;
  }

  finish(): string {
    this.next(true);
    return this.out.finish();
  }
}

function formatted<O, A>(options: Own<O>, args: A): string {
  const line = new Line<O>(options);
  for (const a of args) line.put(a, args.length === 1);
  return line.finish();
}

export function format<A>(...args: A): string {
  return formatted(undefined, args);
}

export function formatWithOptions<O, A>(options: Own<O>, ...args: A): string {
  return formatted(options, args);
}
