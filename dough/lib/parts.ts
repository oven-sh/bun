/** What the compiler makes of a part of a string, as long as nothing needs it as a string of its own. */
export class $Part implements Value {
  constructor(
    readonly base: Str8 | Str16,
    readonly from: u32,
    readonly length: Int<0, 2147483647>,
    private made: string | null,
  ) {}

  text(): string {
    "use inline";
    return (this.made ??= this.base.text(this.from, this.from + this.length));
  }

  private hasAt(at: int, s: string): boolean {
    "use inline";
    return $isAt(this.base, this.from + at, s);
  }

  is(s: string): boolean {
    "use inline";
    return s.length === this.length && this.hasAt(0, s);
  }

  startsWith(what: string, from: int = 0): boolean {
    "use inline";
    const i = Math.min(Math.max(from, 0), this.length);
    return i + what.length <= this.length && this.hasAt(i, what);
  }

  endsWith(what: string): boolean {
    "use inline";
    return what.length <= this.length && this.hasAt(this.length - what.length, what);
  }

  charCodeAt(i: int): u16 {
    "use inline";
    check(i >= 0 && i < this.length);
    return $unitAt(this.base, this.from + i);
  }

  $index(i: int): string {
    "use inline";
    return $single(this.charCodeAt(i));
  }

  indexOf(what: string, from: int = 0): int {
    "use inline";
    const i = Math.min(Math.max(from, 0), this.length), found = what.length === 0 ? this.from + i : placeIn(this.base, this.from + i, this.from + this.length, what);
    return found < 0 ? -1 : found - this.from;
  }

  includes(what: string): boolean {
    "use inline";
    return this.indexOf(what) >= 0;
  }

  $slice(from: int = 0, to: int = this.length): $Part {
    "use inline";
    const start = $relative(from, this.length), count = Math.max($relative(to, this.length) - start, 0);
    return new $Part(this.base, this.from + start, count, count === this.length ? this.made : null);
  }

  $substring(from: int, to: int = this.length): $Part {
    "use inline";
    return this.$slice(Math.max(Math.min(from, to), 0), Math.max(from, to, 0));
  }

  $trim(): $Part {
    "use inline";
    let from = 0, to: int = this.length;
    while (from < to && $isSpace($unitAt(this.base, this.from + from))) from++;
    while (to > from && $isSpace($unitAt(this.base, this.from + to - 1))) to--;
    return this.$slice(from, to);
  }

  $split(separator: string): $Pieces {
    "use inline";
    return new $Pieces(this.base, this.from, this.from + this.length, separator);
  }

  slice(from: int = 0, to: int = this.length): string {
    "use inline";
    return this.$slice(from, to).text();
  }

  substring(from: int, to: int = this.length): string {
    "use inline";
    return this.$substring(from, to).text();
  }

  trim(): string {
    "use inline";
    return this.$trim().text();
  }

  toLowerCase(): string {
    "use inline";
    const base = this.base;
    return base instanceof Str8 ? $mapBytes(base, 65, this.from, this.from + this.length)! : this.text().toLowerCase();
  }

  toUpperCase(): string {
    "use inline";
    const base = this.base;
    return base instanceof Str8 ? $mapBytes(base, 97, this.from, this.from + this.length)! : this.text().toUpperCase();
  }

  $parseInt(radix: i32 = 0): number {
    "use inline";
    return $integerIn(this.base, this.from, this.from + this.length, radix);
  }

  $parseFloat(): number {
    "use inline";
    return $floatIn(this.base, this.from, this.from + this.length);
  }

  $Number(): number {
    "use inline";
    return $numberIn(this.base, this.from, this.from + this.length);
  }
}

function placeIn(base: Str8 | Str16, from: int, to: int, what: string): int {
  "use inline";
  return base instanceof Str8 && what instanceof Str8 && what.length === 1 ? $findByte(base, from, to, what.chars[0]) : $find(base, from, to, $baseOf(what), $startOf(what), what.length);
}

/** What `split` would return, one after the other. The separator is not empty. */
export class $Pieces implements Value {
  private from: u32 = 0;
  private count: Int<0, 2147483647> = 0;
  constructor(
    private readonly base: Str8 | Str16,
    private next: u32,
    private readonly end: u32,
    private readonly separator: string,
  ) {}

  $next(): boolean {
    "use inline";
    if (this.next > this.end) return false;
    const found = placeIn(this.base, this.next, this.end, this.separator), to = found < 0 ? this.end : found;
    this.from = this.next;
    this.count = to - this.from;
    this.next = to + (found < 0 ? 1 : this.separator.length);
    return true;
  }

  $cur(): $Part {
    "use inline";
    return new $Part(this.base, this.from, this.count, null);
  }

  take(): $Part {
    "use inline";
    check(this.$next());
    return this.$cur();
  }
}
