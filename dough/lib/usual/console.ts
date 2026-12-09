import { hasColors, pretty } from "../../bun/text/colors.ts";

let indent = 0;
const counts = new Map<string, int>();
const clocks = new Map<string, number>();

function wholeText(n: number): string {
  if (!isFinite(n)) return "NaN";
  if ($str(n).includes("e")) return $str(n).slice(0, n < 0 ? 2 : 1);
  if (Math.abs(n) >= 2 ** 63) return (n < 0 ? "-" : "") + "9223372036854775807";
  return Math.abs(n) > 2 ** 53 ? $str(Math.trunc(n / 1e9)) + $str(1e9 + Math.abs(n % 1e9)).slice(1) : $str(0 + Math.trunc(n));
}

function isWrappedText<T>(x: T): boolean {
  return $mentions("%wraps") && $asMade(x, (it): boolean => $hasMember(it, "$shape") && typeof it.$inside === "string");
}

class Line {
  readonly p: $Printer;
  /** The text whose `%s` and the like are being replaced, and how much of it has been written */
  private format = "";
  private done = 0;
  private isFirst = true;

  private end = "\n";

  constructor(isColored: boolean, deepest: int = 2) {
    this.p = new $Printer(indent, deepest);
    this.p.hasColors = isColored;
    this.p.writeIndent();
  }

  fd: 1 | 2 = 1;

  redden(): void {
    this.p.out.add("\x1b[0m\x1b[31m");
    this.end = "\x1b[0m\n";
  }

  /** The letter after the next `%`, or 0 once all has been written */
  private next(): u16 {
    const { format, p } = this;
    for (let i = format.indexOf("%", this.done); i >= 0 && i + 1 < format.length; i = format.indexOf("%", i + 1)) {
      const c = format.charCodeAt(++i);
      if (!"sdifjoOc%".includes(format[i])) continue;
      p.out.addPart(format, this.done, c === 37 ? i : i - 1);
      this.done = i + 1;
      if (c !== 37) return c;
      i++;
    }
    this.flush();
    return 0;
  }

  private flush(): void {
    this.p.out.addPart(this.format, this.done, this.format.length);
    this.format = "";
    this.done = 0;
  }

  private replace<T>(c: u16, x: T): void {
    if (c === 99) return;
    if (!$mentions("%") && !$isUntyped()) return check(false);
    if (!$isDynamic(x) && (typeof x === "string" || typeof x === "number" || typeof x === "boolean")) return this.fill(c, x);
    try {
      this.fill(c, x);
    } catch (e) {
      $print(this.fd, this.p.out.finish());
      throw e;
    }
  }

  private fill<T>(c: u16, x: T): void {
    if (c === 115 && isWrappedText(x)) this.p.value(x);
    else if (c === 115) this.p.string($textOf(x));
    else if (c === 100 || c === 105) this.p.add(wholeText(typeof x === "symbol" ? NaN : $plus(x)));
    else if (c === 102) this.p.add($str(typeof x === "symbol" ? NaN : $plus(x)));
    else if (c === 106) this.p.add($json(x) ?? "");
    else this.p.value(x);
  }

  private text(s: string, isLast: boolean): void {
    if (isLast || !s.includes("%")) return isLast ? this.p.string(s) : void ((this.p.column += utf8Length(s)), this.p.out.add(s));
    this.p.column += utf8Length(s);
    this.format = s;
  }

  /** The letter that it is to replace, or 0 */
  private begin(): u16 {
    const c = this.format === "" ? 0 : this.next();
    if (c !== 0) return c;
    if (!this.isFirst) this.p.out.add(" ");
    this.isFirst = false;
    return 0;
  }

  private other<T>(it: T, isLast: boolean): void {
    if ($hasMember(it, "$show") && $hasMember(it, "exec")) return isLast ? this.p.value(it) : this.text(it.toString(), false);
    if (!isLast && isWrappedText(it)) return this.text($textOf(it), false);
    this.p.value(it);
  }

  put<T>(x: T, isLast: boolean): void {
    if (!$isDynamic(x) && $hasMember(x, "$next") && (!$isUntyped() || $mentions("%mixed")) && !$mentions("%iterators") && !$isGuest()) $leaveUntyped("An iterator is shown");
    const c = this.begin();
    if (c !== 0) this.replace(c, x);
    else if (typeof x === "string") this.text(x, isLast);
    else if ($mentions("custom")) this.carefully(x, isLast);
    else $asMade(x, it => this.other(it, isLast));
  }

  private carefully<T>(x: T, isLast: boolean): void {
    try {
      $asMade(x, it => this.other(it, isLast));
    } catch (e) {
      $print(this.fd, this.p.out.finish());
      throw e;
    }
  }

  finish(): string {
    this.flush();
    this.p.out.add(this.end);
    return this.p.out.finish();
  }
}

function print<A>(fd: 1 | 2, args: A, isError: boolean = false): void {
  if (args.length === 0) return $print(1, "\n");
  const made = new Line(hasColors(fd));
  made.fd = fd;
  let left = args.length;
  made.p.isComplaint = isError;
  for (const a of args) {
    if (isError && left === args.length && made.p.hasColors && (left > 1 || $asMade(a, (it): boolean => typeof it === "string" || ($hasMember(it, "$show") && $hasMember(it, "exec"))))) made.redden();
    made.put(a, --left === 0);
  }
  $print(fd, made.finish());
}

function alone<T>(fd: 1 | 2, x: T): void {
  if ($isPartOf<T, string>()) {
    if (indent === 0) return $print(fd, x + "\n");
  }
  const made = new Line(hasColors(fd));
  made.put(x, true);
  $print(fd, made.finish());
}

export abstract class console$more {
  static log$0(): void {
    $print(1, "\n");
  }

  static log$1<T>(x: T): void {
    alone(1, x);
  }

  static log<A>(...args: A): void {
    print(1, args);
  }

  static info<A>(...args: A): void {
    print(1, args);
  }

  static debug<A>(...args: A): void {
    print(1, args);
  }

  static warn<A>(...args: A): void {
    print(2, args);
  }

  static error<A>(...args: A): void {
    print(2, args, true);
  }

  static assert<T, A>(holds: T, ...args: A): void {
    if (holds) return;
    if (args.length > 0) print(2, args, true);
    else $print(2, pretty("<r><red>Assertion failed<r>\n", hasColors(2)));
  }

  static group<A>(...args: A): void {
    if (args.length > 0) print(1, args);
    indent++;
  }

  static groupCollapsed<A>(...args: A): void {
    if (args.length > 0) print(1, args);
    indent++;
  }

  static write(...texts: string[]): number {
    const all = texts.join("");
    $print(1, all);
    return new TextEncoder().encode(all).length;
  }

  static clear(): void {
    if (hasColors(1) || hasColors(2)) $print(hasColors(2) ? 2 : 1, "\x1b[2J\x1b[3J\x1b[H");
  }

  static timeStamp(label?: unknown): void {}

  static profile(label?: unknown): void {}

  static profileEnd(label?: unknown): void {}

  static dirxml<A>(...args: A): void {
    if (args.length > 0) print(1, args);
  }

  static dir<T>(x: T, options?): void {
    const depth = options !== undefined && "depth" in options ? options.depth : undefined, colors = options !== undefined && "colors" in options ? options.colors : undefined, made = new Line(typeof colors === "boolean" ? colors : hasColors(1), depth === null ? 65535 : depth === undefined ? 2 : Math.min(Math.max(Math.trunc(depth) || 0, 0), 2147483647) & 65535);
    made.put(x, true);
    $print(1, made.finish());
  }

  static table<T>(data: T, names?): void {
    $asMade(data, it => ($kindOf(it) === $Kind.Primitive ? alone(1, it) : $print(1, $tableOf(it, names, indent, hasColors(1)))));
  }

  static count(name: string = "default"): void {
    counts.set(name, (counts.get(name) ?? 0) + 1);
    $print(1, pretty("<r>", hasColors(1)) + name + pretty("<d>: <r><yellow>" + counts.get(name)! + "<r>\n", hasColors(1)));
  }

  static countReset(name: string = "default"): void {
    counts.delete(name);
  }

  static time(name: string = "default"): void {
    if (!clocks.has(name)) clocks.set(name, performance.now());
  }

  static timeLog<A>(name: string = "default", ...args: A): void {
    const p = new $Printer(0, 2), since = clocks.get(name);
    if (since === undefined) return;
    const ms = Math.trunc((performance.now() - since) * 1000) / 1000;
    p.hasColors = hasColors(2);
    p.out.add(pretty("<r><d>[<b>" + (ms >= 1500.5 ? (ms / 1000).toFixed(2) + "s" : ms.toFixed(2) + "ms") + "<r><d>]<r>", p.hasColors) + (name === "" ? "" : " " + name));
    for (const a of args) p.out.add(" "), p.value(a);
    $print(2, p.out.finish() + "\n");
  }

  static timeEnd(name: string = "default"): void {
    console.timeLog(name);
    clocks.delete(name);
  }

  static groupEnd(): void {
    indent = Math.max(indent - 1, 0);
  }
}
