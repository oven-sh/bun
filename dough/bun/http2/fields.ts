"use dough";
// RFC 9113, 8.1 to 8.3: which header sections make sense
import { lowered } from "../net/ascii.ts";
import { Field } from "./hpack.ts";

const enum Is {
  Method = 1,
  Scheme = 2,
  Authority = 4,
  Path = 8,
  Status = 16,
  Protocol = 32,
  Pseudo = 63,
  Wrong = 64,
  /** It has a control character. */
  Dropped = 128,
  Host = 256,
  Length = 512,
  /** Of a host: it could not be an authority. */
  Odd = 1024,
  /** Of the protocol: it begins or ends with a space. */
  Padded = 2048,
}

const PSEUDO = [":method", ":scheme", ":authority", ":path", ":status", ":protocol"];
const OF_HTTP_1 = ["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade"];
const IN_TOKENS = "!#$%&'*+-.^_`|~";

function isLetter(c: int): boolean {
  return (c | 32) >= 97 && (c | 32) <= 122;
}

function consistsOf(text: string, from: int, more: string, allowsCapitals: boolean): boolean {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (!(c >= 97 && c <= 122) && !(c >= 48 && c <= 57) && !(allowsCapitals && isLetter(c)) && !more.includes(text[i])) return false;
  }
  return true;
}

export function isToken(name: string, from: int): boolean {
  return consistsOf(name, from, IN_TOKENS, false);
}

export function isOfConnection(name: string): boolean {
  return OF_HTTP_1.includes(name);
}

export function breaksLines(value: string): boolean {
  for (let i = 0; i < value.length; i++) if (value.charCodeAt(i) <= 13 && ((1 << value.charCodeAt(i)) & 0x2401) !== 0) return true;
  return false;
}

function has(value: string, below: u8): boolean {
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if ((c < below && (c !== 9 || below > 32)) || c === 127) return true;
  }
  return false;
}

function isAuthority(value: string): boolean {
  return consistsOf(value, 0, "!$%&'()*+,-.:;=[]_~", true);
}

function suits(kind: Is, value: string): boolean {
  if (kind === Is.Method) return consistsOf(value, 0, IN_TOKENS, true);
  if (kind === Is.Path) return !has(value, 33);
  if (kind === Is.Scheme) return isLetter(value.charCodeAt(0)) && consistsOf(value, 0, "+-.", true);
  if (kind === Is.Authority) return isAuthority(value);
  return kind !== Is.Status || (value.length === 3 && lengthIn(value) >= 100 && value !== "101");
}

/** -1 if it is no number */
function lengthIn(value: string): number {
  for (let i = 0; i < value.length; i++) if (value.charCodeAt(i) < 48 || value.charCodeAt(i) > 57) return -1;
  return value === "" || Number(value) >= 2 ** 64 ? -1 : Number(value);
}

function traitsOf({ name, value }: Field): i32 {
  const isPseudo = name.startsWith(":");
  if (name.length === Number(isPseudo) || !isToken(name, isPseudo ? 1 : 0) || breaksLines(value)) return Is.Wrong;
  if (isPseudo) {
    const kind = PSEUDO.includes(name) ? 1 << PSEUDO.indexOf(name) : Is.Wrong;
    if (value === "" || has(value, 32) || !suits(kind, value)) return kind | Is.Wrong;
    const isSpace = (c: string): boolean => c === " " || c === "\t";
    if (!isSpace(value[0]) && !isSpace(value[value.length - 1])) return kind;
    return kind === Is.Protocol && value.trim() !== "" ? kind | Is.Padded : kind | Is.Wrong;
  }
  if (isOfConnection(name) || (name === "te" && lowered(value) !== "trailers")) return Is.Wrong;
  if (name === "content-length") return lengthIn(value) < 0 ? Is.Wrong : Is.Length;
  return (name !== "host" ? 0 : isAuthority(value) ? Is.Host : Is.Host | Is.Odd) | (has(value, 32) ? Is.Dropped : 0);
}

export class Section {
  readonly fields: Field[] = [];
  isMalformed = false;
  isInformational = false;
  status = "";
  hasHost = false;
  /** -1 if it is not said */
  length: number = -1;
  private seen = 0;
  private hasRegular = false;
  method = "";
  private scheme = "";
  authority = "";
  path = "";

  constructor(
    private readonly isForServer: boolean,
    private readonly isTrailer: boolean,
    private readonly allowsProtocol: boolean,
    private readonly isStrict: boolean,
  ) {}

  add(f: Field): void {
    if (this.isMalformed) return;
    const traits = f.traits >= 0 ? f.traits : (f.traits = traitsOf(f));
    const kind = traits & Is.Pseudo;
    if (traits === 0) {
      this.hasRegular = true;
    } else if ((traits & Is.Wrong) !== 0) {
      this.isMalformed = true;
    } else if (kind !== 0) {
      this.isMalformed = this.hasRegular || this.isTrailer || (this.seen & kind) !== 0 || (kind === Is.Status) === this.isForServer;
      this.isMalformed ||= kind === Is.Protocol && (!this.allowsProtocol || (this.isStrict && (traits & Is.Padded) !== 0));
      this.seen |= kind;
      if (kind === Is.Status) this.isInformational = (this.status = f.value).startsWith("1");
      else if (kind === Is.Method) this.method = f.value;
      else if (kind === Is.Scheme) this.scheme = f.value;
      else if (kind === Is.Path) this.path = f.value;
      else if (kind === Is.Authority) this.authority = f.value;
    } else {
      this.hasRegular = true;
      if ((traits & Is.Host) !== 0 && this.isForServer) {
        if ((traits & Is.Odd) !== 0) return;
        this.isMalformed = f.value === "" || this.hasHost;
        this.hasHost = true;
      }
      if (traits === Is.Length) {
        this.isMalformed = this.length >= 0;
        this.length = lengthIn(f.value);
      }
      if ((traits & Is.Dropped) !== 0) return;
    }
    if (!this.isMalformed) this.fields.push(f);
  }

  get isConnect(): boolean {
    return this.method === "CONNECT";
  }

  isWholeRequest(): boolean {
    const { seen } = this,
      hasProtocol = (seen & Is.Protocol) !== 0,
      hasAuthority = (seen & Is.Authority) !== 0;
    if (this.isConnect && !hasProtocol) return (seen & (Is.Scheme | Is.Path)) === 0 && hasAuthority;
    if ((~seen & (Is.Method | Is.Scheme | Is.Path)) !== 0 || !(hasAuthority || this.hasHost)) return false;
    if (hasProtocol && !(this.isConnect && hasAuthority)) return false;
    if (this.path.startsWith("/") || (this.path === "*" && this.method === "OPTIONS")) return true;
    return !["http", "https"].includes(lowered(this.scheme));
  }
}

const enum Role {
  Method = 1,
  Scheme = 2,
  Authority = 4,
  Path = 8,
  Pseudo = 15,
  Plain = 16,
  Host,
  Length,
  Expect,
  /** Not in a request, but after its body */
  Late,
  Wrong,
}

function isBlank(c: int): boolean {
  return c === 32 || c === 9;
}

function isOddValue(value: string): boolean {
  for (let i = 0; i < value.length; i++) if (value.charCodeAt(i) < 32 && value.charCodeAt(i) !== 9) return true;
  return value !== "" && (isBlank(value.charCodeAt(0)) || isBlank(value.charCodeAt(value.length - 1)));
}

function roleOf({ name, value }: Field): Role {
  const isPseudo = name.startsWith(":");
  if (name.length === Number(isPseudo) || !isToken(name, isPseudo ? 1 : 0) || isOddValue(value)) return Role.Wrong;
  if (name === ":method") return value !== "" && consistsOf(value, 0, IN_TOKENS, true) ? Role.Method : Role.Wrong;
  if (name === ":path") return value !== "" && !value.includes(" ") && !value.includes("\t") ? Role.Path : Role.Wrong;
  if (name === ":authority") return value !== "" && !value.includes("@") ? Role.Authority : Role.Wrong;
  if (isPseudo) return name === ":scheme" && value !== "" ? Role.Scheme : Role.Wrong;
  if (isOfConnection(name) || (name === "te" && lowered(value) !== "trailers")) return Role.Late;
  if (name === "content-length") return value.length > 18 || lengthIn(value) < 0 ? Role.Late : Role.Length;
  return name === "host" ? Role.Host : name === "expect" ? Role.Expect : Role.Plain;
}

/** What `Bun.serve` is sent */
export class Plea {
  /** Without the host */
  readonly fields: Field[] = [];
  /** -1 if it is not said */
  length: number = -1;
  expects = false;
  method = "";
  path = "";
  private authority = "";
  private otherHost = "";
  private seen = 0;
  private hasRegular = false;
  private isMalformed = false;
  private hasWrong = false;

  add(f: Field): void {
    const role = f.role >= 0 ? f.role : (f.role = roleOf(f));
    if (role <= Role.Pseudo) {
      this.isMalformed ||= this.hasRegular || (this.seen & role) !== 0;
      this.seen |= role;
      if (role === Role.Method) this.method = f.value;
      else if (role === Role.Path) this.path = f.value;
      else if (role === Role.Authority) this.authority = f.value;
      return;
    }
    this.hasRegular = true;
    if (role === Role.Host) {
      this.isMalformed ||= this.otherHost !== "";
      this.otherHost = f.value;
      return;
    }
    if (role === Role.Length) {
      this.isMalformed ||= this.length >= 0;
      this.length = lengthIn(f.value);
    } else if (role === Role.Expect) {
      this.expects = lowered(f.value) === "100-continue";
    } else if (role !== Role.Plain) {
      this.isMalformed = true;
      this.hasWrong ||= role === Role.Wrong;
    }
    if (!this.isMalformed) this.fields.push(f);
  }

  get isConnect(): boolean {
    return this.method === "CONNECT";
  }

  get host(): string {
    return this.authority || this.otherHost;
  }

  get isRequest(): boolean {
    const { seen, path, otherHost } = this;
    if (this.isMalformed || this.host === "" || (otherHost !== "" && otherHost !== this.host)) return false;
    if (this.isConnect) return seen === (Role.Method | Role.Authority);
    return (~seen & (Role.Method | Role.Scheme | Role.Path)) === 0 && (path.startsWith("/") || (path === "*" && this.method === "OPTIONS"));
  }

  get isTrailer(): boolean {
    return !this.hasWrong && this.seen === 0;
  }
}
