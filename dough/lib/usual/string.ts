export function $substituted(template: string, matched: string, s: string, at: int, captures: (string | undefined)[], named: (name: string) => string | null): string {
  if (!template.includes("$")) return template;
  const digitAt = (i: int): int => (i < template.length && (template.charCodeAt(i) ^ 48) < 10 ? template.charCodeAt(i) ^ 48 : -1);
  const out = new TextBuilder();
  for (let i = 0; i < template.length; i++) {
    const c = template.charCodeAt(i), next = c === 36 && i + 1 < template.length ? template.charCodeAt(i + 1) : 0, first = c === 36 ? digitAt(i + 1) : -1;
    if (next === 36 || next === 38 || next === 96 || next === 39) {
      out.add(next === 36 ? "$" : next === 38 ? matched : next === 96 ? s.slice(0, at) : s.slice(at + matched.length));
      i++;
      continue;
    }
    const both = first >= 0 && digitAt(i + 2) >= 0 ? first * 10 + digitAt(i + 2) : 0, group = both >= 1 && both <= captures.length ? both : first;
    if (group >= 1 && group <= captures.length) {
      out.add(captures[group - 1] ?? "");
      i += group === both ? 2 : 1;
      continue;
    }
    const end = next === 60 ? template.indexOf(">", i) : -1, found = end < 0 ? null : named(template.slice(i + 2, end));
    if (found === null) out.addCode(c);
    else out.add(found), (i = end);
  }
  return out.finish();
}

function replacement(by, s: string, what: string, at: int): string {
  if (typeof by === "function") return $textOf($calledWith(by, what, (i: int) => (i === 0 ? what : i === 1 ? at : i === 2 ? s : undefined), 3));
  return $substituted($textOf(by), what, s, at, [], () => null);
}

export function $replacedText(s: string, what: string, by, isAll: boolean): string {
  const out = new TextBuilder();
  let done = 0, widest = s;
  for (let at = s.indexOf(what); at >= 0; at = at + Math.max(what.length, 1) > s.length ? -1 : s.indexOf(what, at + Math.max(what.length, 1))) {
    if (!isAll && $mentions("%shows texts") && $narrowOf(s) === null) return s.slice(0, at) + replacement(by, s, what, at) + s.slice(at + what.length);
    out.addPart(s, done, at);
    const put = replacement(by, s, what, at);
    out.add(put);
    widest = $widerOf(widest, typeof by === "string" ? by : put);
    done = at + what.length;
    if (!isAll) break;
  }
  out.addPart(s, done, s.length);
  return $asWideAs(out.finish(), widest);
}

export function $atMost<T>(parts: Own<T[]>, limit: number): T[] {
  if (parts.length > limit >>> 0) parts.length = limit >>> 0;
  return parts;
}

export abstract class $Part$units {
  $unitOrNaN(i: int) {
    "use inline";
    return i >= 0 && i < this.length ? this.charCodeAt(i) : NaN;
  }

  $unitOrZero(i: int): u16 {
    "use inline";
    return i >= 0 && i < this.length ? this.charCodeAt(i) : 0;
  }

  $unitOrLess(i: int): i32 {
    "use inline";
    return i >= 0 && i < this.length ? this.charCodeAt(i) : -1;
  }

  $unitOrMore(i: int): i32 {
    "use inline";
    return i >= 0 && i < this.length ? this.charCodeAt(i) : 65536;
  }
}

let language: string | null = null;

export function $mustBeEnglish(): void {
  language ??= getenv("LC_ALL") || getenv("LC_MESSAGES") || getenv("LANG") || "C";
  check(language.startsWith("en_US") || language.startsWith("C") || language === "POSIX");
}

function tooOften(count: int): never {
  throw new RangeError(count < 0 || count >= 2 ** 52 ? "String.prototype.repeat argument must be greater than or equal to 0 and not be Infinity" : "Out of memory");
}

export abstract class String$more {
  static raw<T, A>(template: T, ...values: A): string {
    const out = new TextBuilder(), parts = template.raw;
    let i = 0;
    for (const value of values) if (i + 1 < parts.length) out.add($textOf(parts[i++])), out.add($textOf(value));
    while (i < parts.length) out.add($textOf(parts[i++]));
    return out.finish();
  }

  static $call<T>(x: T): string {
    return $stringOf(x);
  }

  static $call$0(): string {
    return "";
  }

  static fromCodePoint<A>(...codes: A): string {
    const out = new TextBuilder();
    for (const each of codes) {
      const code = $numberOf(each);
      if (code >>> 0 !== code || code > 0x10ffff) throw new RangeError("Arguments contain a value that is out of range of code points");
      if (code > 0xffff) out.addCode(0xd7c0 + (code >>> 10)), out.addCode(0xdc00 + (code & 1023));
      else out.addCode(code & 0xffff);
    }
    return out.finish();
  }

  repeat(count: int): string {
    if (count < 0 || count * this.length > 2147483647) tooOften(count);
    return this.$$repeat(count);
  }

  toLocaleString(): string {
    return this;
  }

  substr(from: int, count: int = this.length): string {
    const start = $relative(from, this.length);
    return this.slice(start, start + Math.max(Math.min(count, this.length - start), 0));
  }

  concat<A>(...all: A): string {
    let s: string = this;
    for (const each of all) s += $textOf(each);
    return s;
  }

  charCodeAt$0() {
    return this.length === 0 ? NaN : this.$$charCodeAt(0);
  }

  codePointAt(i: int = 0): Int<0, 0x10ffff> | undefined {
    "use inline";
    return i >= 0 && i < this.length ? this.$$codePointAt(i) : undefined;
  }

  $unitOrNaN(i: int) {
    "use inline";
    return i >= 0 && i < this.length ? this.$$charCodeAt(i) : NaN;
  }

  $unitOrZero(i: int): u16 {
    "use inline";
    return i >= 0 && i < this.length ? this.$$charCodeAt(i) : 0;
  }

  $unitOrLess(i: int): i32 {
    "use inline";
    return i >= 0 && i < this.length ? this.$$charCodeAt(i) : -1;
  }

  $unitOrMore(i: int): i32 {
    "use inline";
    return i >= 0 && i < this.length ? this.$$charCodeAt(i) : 65536;
  }

  toWellFormed(): string {
    return this.isWellFormed() ? this : $withUtf8(this, bytes => $decodeUtf8(bytes));
  }

  split$0(): string[] {
    return [this];
  }

  split$2<L>(separator, limit: L): string[] {
    return $atMost(this.split(separator), limit === undefined ? -1 : $plus(limit));
  }

  replace(what: string, by): string {
    return $replacedText(this, what, by, false);
  }

  replaceAll(what: string, by): string {
    return $replacedText(this, what, by, true);
  }

  trimLeft(): string {
    return this.trimStart();
  }

  trimRight(): string {
    return this.trimEnd();
  }
}

export function $unitOf(code: number): u16 {
  "use inline";
  return (code | 0) & 0xffff;
}

export function $spreadUnits(all: int[], from: Each<unknown>): void {
  for (const code of from) all.push($unitOf($numberOf(code)));
}
