export function $textOfAny(x: unknown): string {
  return (x as Error).toString();
}

export function $numberOfAny(x: unknown): number {
  check(false);
  return NaN;
}

function quoted(s: string): string {
  const out = new TextBuilder();
  out.addQuoted(s);
  return out.finish();
}

function primitive<T>(x: T): string {
  if (typeof x === "string") return quoted(x);
  if (typeof x === "bigint") return $str(x) + "n";
  if (typeof x === "number") return Object.is(x, -0) ? "-0" : $str(x);
  if (typeof x === "boolean" || x == null) return $str(x);
  if ($isDynamic(x)) {
    check(false);
    return "";
  }
  $refuse("console.log prints primitives and short lists of them. Make a string of this");
}

/** Traps where Bun may break the line, of which there are `used` units. */
export function $inspect<T>(x: T, used: int): string {
  if ($isDynamic(x)) return primitive(x);
  if (!Array.isArray(x) || "$offsetOf" in x) return primitive(x);
  const parts: string[] = [];
  for (const e of x) parts.push(primitive(e));
  const text = parts.length === 0 ? "[]" : "[ " + parts.join(", ") + " ]";
  check(parts.length <= 10 && used + text.length <= 72 && !text.includes("\\u"));
  return text;
}

function toJson<T>(x: T): string {
  if (typeof x === "string") return quoted(x);
  if (typeof x === "number") return isFinite(x) ? $str(x) : "null";
  if (typeof x === "boolean") return $str(x);
  if (x == null) return "null";
  const parts: string[] = [];
  if (Array.isArray(x)) {
    for (const e of x) parts.push(toJson(e));
    return "[" + parts.join(",") + "]";
  }
  if (typeof x !== "object") $refuse("JSON has no text for this");
  if ("toJSON" in x) $refuse("'toJSON' is not supported");
  for (const key in x) {
    const value = x[key];
    if (value !== undefined) parts.push(quoted(key) + ":" + toJson(value));
  }
  return "{" + parts.join(",") + "}";
}

export abstract class JSON {
  static stringify<T>(x: Definite<T>): string {
    return toJson(x);
  }
}
