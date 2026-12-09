"use dough";
// The tokens of CSS, as far as selectors are made of them

export const enum Kind {
  End,
  Blank,
  Name,
  Call,
  Id,
  Text,
  Number,
  /** With a unit */
  Amount,
  /** `~=` and the like */
  Match,
  Sign,
  Other,
}

export class Token {
  /** Of a number */
  isWhole = false;
  hasSign = false;

  constructor(
    readonly kind: Kind,
    readonly text: string = "",
    readonly value: number = 0,
  ) {}

  is(sign: string): boolean {
    return this.kind === Kind.Sign && this.text === sign;
  }
}

export function isBlank(c: string): boolean {
  return c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f";
}

function isDigit(c: string): boolean {
  return c >= "0" && c <= "9";
}

function isBreak(c: string): boolean {
  return c === "\n" || c === "\r" || c === "\f";
}

function beginsName(c: string): boolean {
  return (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_" || c === "\0" || c >= "\x80";
}

class Scanner {
  private at: int = 0;

  constructor(private readonly text: string) {}

  private peek(ahead: int = 0): string {
    return this.text.slice(this.at + ahead, this.at + ahead + 1);
  }

  private isEscape(ahead: int): boolean {
    return this.peek(ahead) === "\\" && !isBreak(this.peek(ahead + 1));
  }

  private isName(ahead: int = 0): boolean {
    if (this.peek(ahead) !== "-") return beginsName(this.peek(ahead)) || this.isEscape(ahead);
    return beginsName(this.peek(ahead + 1)) || this.peek(ahead + 1) === "-" || this.isEscape(ahead + 1);
  }

  private isInName(): boolean {
    const c = this.peek();
    return beginsName(c) || isDigit(c) || c === "-" || this.isEscape(0);
  }

  private skipBreak(): void {
    this.at += this.text.startsWith("\r\n", this.at) ? 2 : 1;
  }

  private escape(): string {
    const start = ++this.at;
    while (this.at < start + 6 && this.peek() !== "" && "0123456789abcdefABCDEF".includes(this.peek())) this.at++;
    if (this.at === start) return this.plain() || "�";
    const code = parseInt(this.text.slice(start, this.at), 16);
    if (isBlank(this.peek())) this.skipBreak();
    return code === 0 || code > 0x10ffff || (code >= 0xd800 && code < 0xe000) ? "�" : String.fromCodePoint(code >>> 0);
  }

  private plain(): string {
    const c = this.peek();
    this.at++;
    return c === "\0" ? "�" : c;
  }

  private name(): string {
    let name = "";
    while (this.isInName()) name += this.peek() === "\\" ? this.escape() : this.plain();
    return name;
  }

  private quoted(quote: string): Token {
    let text = "";
    for (this.at++; this.peek() !== quote && this.peek() !== ""; ) {
      if (isBreak(this.peek())) return new Token(Kind.Other);
      if (this.peek() !== "\\") text += this.plain();
      else if (this.peek(1) === "") this.at++;
      else if (!isBreak(this.peek(1))) text += this.escape();
      else this.at++, this.skipBreak();
    }
    this.at++;
    return new Token(Kind.Text, text);
  }

  private isNumber(): boolean {
    const signs = this.peek() === "+" || this.peek() === "-" ? 1 : 0;
    return isDigit(this.peek(signs)) || (this.peek(signs) === "." && isDigit(this.peek(signs + 1)));
  }

  private digits(): void {
    while (isDigit(this.peek())) this.at++;
  }

  private number(): Token {
    const start = this.at, hasSign = this.peek() === "+" || this.peek() === "-";
    if (hasSign) this.at++;
    this.digits();
    const whole = this.at;
    if (this.peek() === "." && isDigit(this.peek(1))) this.at++, this.digits();
    const signs = this.peek(1) === "+" || this.peek(1) === "-" ? 1 : 0;
    if ((this.peek() === "e" || this.peek() === "E") && isDigit(this.peek(1 + signs))) (this.at += 1 + signs), this.digits();
    const value = Math.min(Math.max(Number(this.text.slice(start, this.at)), -2147483648), 2147483647), isWhole = this.at === whole;
    if (this.peek() === "%") return this.at++, new Token(Kind.Other);
    const token = this.isName() ? new Token(Kind.Amount, this.name(), value) : new Token(Kind.Number, "", value);
    token.isWhole = isWhole;
    token.hasSign = hasSign;
    return token;
  }

  private skip(expected: string): boolean {
    if (!this.text.startsWith(expected, this.at)) return false;
    this.at += expected.length;
    return true;
  }

  next(): Token {
    while (this.skip("/*")) {
      const end = this.text.indexOf("*/", this.at);
      this.at = end < 0 ? this.text.length : end + 2;
    }
    const c = this.peek();
    if (c === "") return new Token(Kind.End);
    if (isBlank(c)) {
      while (isBlank(this.peek())) this.at++;
      return new Token(Kind.Blank);
    }
    if (c === '"' || c === "'") return this.quoted(c);
    if (this.isNumber()) return this.number();
    if (this.skip("-->") || this.skip("<!--")) return new Token(Kind.Other);
    if (this.isName()) {
      const name = this.name();
      return new Token(this.skip("(") ? Kind.Call : Kind.Name, name);
    }
    this.at++;
    if (c === "#" && this.isInName()) return new Token(this.isName() ? Kind.Id : Kind.Other, this.name());
    if (c === "@" && this.isName()) return new Token(Kind.Other, this.name());
    return "~|^$*".includes(c) && this.skip("=") ? new Token(Kind.Match, c) : new Token(Kind.Sign, c);
  }
}

/** Without the end */
export function tokensOf(text: string): Token[] {
  const all: Token[] = [], scanner = new Scanner(text);
  for (let token = scanner.next(); token.kind !== Kind.End; token = scanner.next()) all.push(token);
  return all;
}
