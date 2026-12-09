import { $CodedTypeError } from "./coded.ts";

const BLANK = "\r\n\t ";

function isInToken(c: string): boolean {
  return (c >= "0" && c <= "9") || (c >= "A" && c <= "Z") || (c >= "a" && c <= "z") || "!#$%&'*+-.^_`|~".includes(c);
}

function isQuotable(c: string): boolean {
  return c === "\t" || (c >= " " && c <= "~") || (c >= "\x80" && c <= "\xff");
}

function isToken(text: string): boolean {
  return text !== "" && [...text].every(isInToken);
}

function lower(text: string): string {
  return [...text].map(c => (c >= "A" && c <= "Z" ? asciiLower(c)! : c)).join("");
}

function trimmedEnd(text: string): string {
  let end = text.length;
  while (end > 0 && BLANK.includes(text[end - 1])) end--;
  return text.slice(0, end);
}

function isInvalid(what: string, text: string, at: int): Error {
  return new $CodedTypeError("ERR_INVALID_MIME_SYNTAX", "The MIME syntax for a " + what + ' in "' + text + '" is invalid' + (at >= 0 ? " at " + at : ""));
}

function mustBeToken(what: string, part: string, whole: string): string {
  if (!isToken(part)) throw isInvalid(what, whole, [...part].findIndex(c => !isInToken(c)));
  return part;
}

export class MIMEParams {
  readonly #all = new Map<string, string>();

  private $hasMore(): void {}

  $read(text: string): void {
    for (let at = 0; at < text.length; ) {
      while (at < text.length && BLANK.includes(text[at])) at++;
      let end = at;
      while (end < text.length && text[end] !== ";" && text[end] !== "=") end++;
      const name = lower(text.slice(at, end)), isQuoted = text.at(end + 1) === '"';
      at = end + 1;
      if (text.at(end) !== "=") continue;
      let value = "";
      if (isQuoted) for (at++; at < text.length && text[at] !== '"'; at++) value += text[at] === "\\" && at + 1 < text.length ? text[++at] : text[at];
      end = text.indexOf(";", at);
      if (!isQuoted) value = trimmedEnd(text.slice(at, end < 0 ? text.length : end));
      at = end < 0 ? text.length : end + 1;
      if ((isQuoted || value !== "") && isToken(name) && [...value].every(isQuotable) && !this.#all.has(name)) this.#all.set(name, value);
    }
  }

  delete(name: string): void {
    this.#all.delete(name);
  }

  get(name: string): string | null {
    return this.#all.get(name) ?? null;
  }

  has(name: string): boolean {
    return this.#all.has(name);
  }

  set<N, V>(name: N, value: V): void {
    const key = $textOf(name), text = $textOf(value);
    mustBeToken("parameter name", key, key);
    if (![...text].every(isQuotable)) throw isInvalid("parameter value", text, [...text].findIndex(c => !isQuotable(c)));
    this.#all.set(key, text);
  }

  *entries(): Generator<$Placed<[string, string]>> {
    for (const [name, value] of this.#all) yield [name, value];
  }

  *keys(): Generator<string> {
    for (const each of this.#all.keys()) yield each;
  }

  *values(): Generator<string> {
    for (const each of this.#all.values()) yield each;
  }

  $iter(): Generator<$Placed<[string, string]>> {
    return this.entries();
  }

  [Symbol.iterator](): Generator<$Placed<[string, string]>> {
    return this.entries();
  }

  toString(): string {
    return [...this.#all].map(([name, value]) => name + "=" + (isToken(value) ? value : '"' + value.replaceAll("\\", "\\\\").replaceAll('"', '\\"') + '"')).join(";");
  }

  toJSON(): string {
    return this.toString();
  }
}

export class MIMEType {
  #type: string;
  #subtype: string;
  readonly #params = new MIMEParams();

  constructor(given) {
    const whole = $textOf(given);
    let start = 0;
    while (start < whole.length && BLANK.includes(whole[start])) start++;
    const text = whole.slice(start), slash = text.indexOf("/"), end = text.indexOf(";", slash);
    if (slash < 0) throw isInvalid("type", whole, [...text].findIndex(c => !isInToken(c)));
    this.#type = lower(mustBeToken("type", text.slice(0, slash), whole));
    this.#subtype = lower(mustBeToken("subtype", trimmedEnd(text.slice(slash + 1, end < 0 ? text.length : end)), whole));
    if (end >= 0) this.#params.$read(trimmedEnd(text.slice(end + 1)));
  }

  private $hasMore(): void {}

  get type(): string {
    return this.#type;
  }

  set type(to: string) {
    this.#type = lower(mustBeToken("type", to, to));
  }

  get subtype(): string {
    return this.#subtype;
  }

  set subtype(to: string) {
    this.#subtype = lower(mustBeToken("subtype", to, to));
  }

  get essence(): string {
    return this.#type + "/" + this.#subtype;
  }

  get params(): MIMEParams {
    return this.#params;
  }

  toString(): string {
    const params = this.#params.toString();
    return this.essence + (params === "" ? "" : ";" + params);
  }

  toJSON(): string {
    return this.toString();
  }
}
