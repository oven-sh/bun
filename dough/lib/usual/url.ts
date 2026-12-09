import { formOf, parseForm } from "../../bun/url/form.ts";
import { changedUrl, parseUrl, Part, Scheme, Url } from "../../bun/url/url.ts";
import { $inspected, $quoted } from "./inspecting.ts";

class InvalidUrl extends TypeError {
  code = "ERR_INVALID_URL";

  constructor(
    public input: string,
    public base: string | undefined,
  ) {
    super("Invalid URL");
  }

  $isNameless(): void {}

  $lacks<K>(key: K): boolean {
    return key === "base" && this.base === undefined;
  }

  $eachOwn(visit): void {
    visit("code", this.code);
    visit("input", this.input);
    if (this.base !== undefined) visit("base", this.base);
  }
}

function usv<T>(x: T): string {
  const s = $textOf(x);
  return s.isWellFormed() ? s : $decodeUtf8(new TextEncoder().encode(s));
}

function pairsIn(query: string): string[] {
  return parseForm(query, query.startsWith("?") ? 1 : 0);
}

type Pair = $Placed<[string, string]>;

class Texts implements Value {
  private at: int = -2;
  constructor(
    private readonly of: URLSearchParams,
    private readonly which: int,
  ) {}

  $next(): boolean {
    if (this.at + 3 >= this.of.$pairs.length) return false;
    this.at += 2;
    return true;
  }

  $cur(): string {
    return this.of.$pairs[this.at + this.which];
  }

  other(): string {
    return this.of.$pairs[this.at + 1];
  }
}

class Pairs implements Value {
  constructor(private readonly names: Texts) {}

  $next(): boolean {
    return this.names.$next();
  }

  $cur0(): string {
    return this.names.$cur();
  }

  $cur1(): string {
    return this.names.other();
  }

  $cur(): Pair {
    return [this.$cur0(), this.$cur1()];
  }
}

export class URLSearchParams {
  /** Names and values take turns. */
  $pairs: string[] = [];
  $owner: URL | null = null;

  constructor(init?) {
    $asMade(init, it => {
      if (it === undefined) return;
      if ($kindOf(it) === $Kind.Primitive) this.$pairs = pairsIn(usv(it));
      else if ($isIterable(it)) for (const pair of it) this.addPair($itemsIn(pair, 0));
      else $eachProperty(it, (key, value) => (check(key.isWellFormed()), this.addTexts(key, usv(value))));
    });
  }

  private addPair<T>(both: T[]): void {
    if (both.length !== 2) throw new TypeError("Type error");
    this.addTexts(usv(both[0]), usv(both[1]));
  }

  private addTexts(name: string, value: string): void {
    this.$pairs.push(name, value);
  }

  private find(name: string, from: int): int {
    for (let i = from; i < this.$pairs.length; i += 2) if (this.$pairs[i] === name) return i;
    return -1;
  }

  private drop(name: string, value: string | undefined, from: int): void {
    const all = this.$pairs.slice();
    this.$pairs = all.filter((_, i) => i < from || all[i & ~1] !== name || (value !== undefined && all[i | 1] !== value));
  }

  get size(): int {
    return this.$pairs.length >> 1;
  }

  append<V>(name: string, value: V): void {
    this.addTexts(usv(name), usv(value));
    this.$owner?.$follow();
  }

  delete(name: string, value?: string): void {
    this.drop(usv(name), value === undefined ? undefined : usv(value), 0);
    this.$owner?.$follow();
  }

  get(name: string): string | null {
    const at = this.find(usv(name), 0);
    return at < 0 ? null : this.$pairs[at + 1];
  }

  getAll(name: string): string[] {
    const wanted = usv(name);
    return this.$pairs.filter((_, i) => (i & 1) === 1 && this.$pairs[i - 1] === wanted);
  }

  has(name: string, value?: string): boolean {
    return value === undefined ? this.find(usv(name), 0) >= 0 : this.getAll(name).includes(usv(value));
  }

  set<V>(name: string, value: V): void {
    const key = usv(name), text = usv(value), at = this.find(key, 0);
    if (at < 0) this.$pairs.push(key, text);
    else (this.$pairs[at + 1] = text), this.drop(key, undefined, at + 2);
    this.$owner?.$follow();
  }

  sort(): void {
    const all = this.$pairs.slice(), order = Array.from({ length: this.size }, (_, i): int => i * 2);
    order.sort((a, b) => (all[a] < all[b] ? -1 : all[a] > all[b] ? 1 : a - b));
    this.$pairs = order.flatMap(i => [all[i], all[i + 1]]);
    this.$owner?.$follow();
  }

  entries(): Pairs {
    return new Pairs(this.keys());
  }

  keys(): Texts {
    return new Texts(this, 0);
  }

  values(): Texts {
    return new Texts(this, 1);
  }

  $iter(): Pairs {
    return this.entries();
  }

  [Symbol.iterator](): Pairs {
    return this.entries();
  }

  forEach(visit: (value: string, name: string, all: URLSearchParams) => void): void {
    for (let i = 0; i + 1 < this.$pairs.length; i += 2) visit(this.$pairs[i + 1], this.$pairs[i], this);
  }

  toString(): string {
    return formOf(this.$pairs, 2147483647)!;
  }

  /** What a program gets has a tag. */
  toJSON(key?: string): $Record<string | Gc<string[]>> {
    check(key !== undefined);
    return this.asRecord();
  }

  private asRecord(): $Record<string | Gc<string[]>> {
    const made = new $Record<string | Gc<string[]>>();
    for (const name of new Set(this.keys())) {
      const all = this.getAll(name);
      if (all.length === 1) made.$set(name, all[0]);
      else made.$set(name, all);
    }
    return made;
  }

  $comparedBy(): string {
    return this.toString();
  }

  $show(p): void {
    const before = p.quotesKeys;
    p.quotesKeys = true;
    p.shownAs(this.asRecord(), "URLSearchParams");
    p.quotesKeys = before;
  }

  $inspected(p, level: int): string {
    if (p.isTooDeep(level)) return p.paint("[Object]", "special");
    const parts: string[] = [], text = (i: int): string => p.paint($quoted(this.$pairs[i]), "string");
    for (let i = 0; i < this.$pairs.length; i += 2) parts.push(text(i) + " => " + text(i + 1));
    const length = parts.reduce((all: int, _, i) => all + $quoted(this.$pairs[i * 2]).length + $quoted(this.$pairs[i * 2 + 1]).length + 6, -2);
    if (length > p.breakLength) return p.indented("URLSearchParams {\n  " + parts.join(",\n  ") + " }");
    return parts.length === 0 ? "URLSearchParams {}" : "URLSearchParams { " + parts.join(", ") + " }";
  }
}

function parsed(input: string, base: string | undefined): Url | null {
  const from = base === undefined ? null : parseUrl(base, null);
  return base !== undefined && from === null ? null : parseUrl(input, from);
}

function originOf(url: Url): string {
  if (url.protocol === "ftps:") return url.host === "" ? "ftps:" : "ftps://" + url.host;
  if (url.protocol !== "blob:") return url.origin ?? "null";
  const inner = parseUrl(url.pathname, null);
  if (inner === null || inner.protocol === "blob:") return "null";
  return inner.scheme === Scheme.File ? "file://" + inner.host : originOf(inner);
}

function isInvalid(input: string, base: string | undefined): never {
  throw new InvalidUrl(input, base);
}

export class URL {
  $url: Url;
  private params: URLSearchParams | null = null;

  constructor(input, base?) {
    const text = usv(input), from = base === undefined ? undefined : usv(base);
    this.$url = parsed(text, from) ?? isInvalid(text, from);
  }

  static canParse<I, B>(input: I, base?: B): boolean {
    return parsed(usv(input), base === undefined ? undefined : usv(base)) !== null;
  }

  static parse<I, B>(input: I, base?: B): URL | null {
    return URL.canParse(input, base) ? new URL(input, base) : null;
  }

  private change(part: Part, to: string): void {
    this.$url = changedUrl(this.$url, part, usv(to)) ?? this.$url;
  }

  private tell(): void {
    if (this.params !== null) this.params.$pairs = pairsIn(this.$url.search);
  }

  $follow(): void {
    this.change(Part.Query, this.params!.size === 0 ? "" : "?" + this.params!.toString());
  }

  get href(): string {
    return this.$url.href;
  }

  set href(to: string) {
    this.$url = parseUrl(usv(to), null) ?? isInvalid(usv(to), undefined);
    this.tell();
  }

  get origin(): string {
    return originOf(this.$url);
  }

  get protocol(): string {
    return this.$url.protocol;
  }

  set protocol(to: string) {
    this.change(Part.Scheme, to);
  }

  get username(): string {
    return this.$url.username;
  }

  set username(to: string) {
    this.change(Part.User, to);
  }

  get password(): string {
    return this.$url.password;
  }

  set password(to: string) {
    this.change(Part.Password, to);
  }

  get host(): string {
    return this.$url.host;
  }

  set host(to: string) {
    this.change(Part.Host, to);
  }

  get hostname(): string {
    return this.$url.hostname;
  }

  set hostname(to: string) {
    this.change(Part.Hostname, to);
  }

  get port(): string {
    return this.$url.port;
  }

  set port(to: string) {
    this.change(Part.Port, to);
  }

  get pathname(): string {
    return this.$url.pathname;
  }

  set pathname(to: string) {
    this.change(Part.Path, to);
  }

  get hash(): string {
    return this.$url.hash;
  }

  set hash(to: string) {
    this.change(Part.Hash, to);
  }

  get search(): string {
    return this.$url.search;
  }

  set search(to: string) {
    this.change(Part.Query, to);
    this.tell();
  }

  get searchParams(): URLSearchParams {
    if (this.params !== null) return this.params;
    const made = new URLSearchParams(this.$url.search);
    made.$owner = this;
    return (this.params = made);
  }

  toString(): string {
    return this.$url.href;
  }

  toJSON(): string {
    return this.$url.href;
  }

  $comparedBy(): string {
    return this.$url.href;
  }

  $show(p): void {
    p.out.add($inspected(this, p.hasColors));
  }

  $inspected(p, level: int): string {
    check(!p.showHidden);
    if (p.isTooDeep(level)) return "URL {}";
    const { href, origin, protocol, username, password, host, hostname, port, pathname, search, searchParams, hash } = this;
    return p.indented("URL " + p.anew().value({ href, origin, protocol, username, password, host, hostname, port, pathname, search, searchParams, hash }));
  }
}
