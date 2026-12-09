// The forms that keys come in, as engine/host/js/crypto-keys.js has them. What is locked, or of a rarer kind, is for programs without types.
import { Digest, digestOf, sizeOf } from "../../bun/crypto/hash.ts";
import * as keys from "../../bun/crypto/keys.ts";
import { KeyKind, PrivateKey, PublicKey, Scheme } from "../../bun/crypto/keys.ts";
import { randomSecret } from "../../bun/crypto/random.ts";
import { malformed, Malformed, NOTHING } from "../../bun/crypto/reader.ts";
import type { Bytes } from "../../bun/crypto/reader.ts";
import { curveOf } from "../../bun/crypto/weierstrass.ts";
import { Buffer } from "./bytes.ts";
import { $CodedError, $CodedTypeError } from "./coded.ts";
import { $inspected } from "./inspecting.ts";

export type Jwk = $Shared<$Record<unknown>>;

const LIBRARIES = new Map<number, string>([[3, "BN_bignum"], [4, "RSA_RSA"], [6, "EVP_public key"], [9, "PEM_PEM"], [12, "ASN1_ASN.1 encoding"], [15, "EC_elliptic curve"], [19, "PKCS8"]]);
const OF_POINTS = "BUFFER_TOO_SMALL 100 INVALID_COMPRESSED_POINT 107 INVALID_ENCODING 109 INVALID_FORM 111 INVALID_PRIVATE_KEY 113 POINT_IS_NOT_ON_CURVE 120 DECODE_ERROR 128 GROUP_MISMATCH 130 INVALID_SCALAR 133".split(" ");
const OF_PEM = "BAD_BASE64_DECODE 100 BAD_END_LINE 102 NO_START_LINE 110 NO_DATA 116".split(" ");

/** As BoringSSL would report it */
export class Reported extends Error {
  opensslErrorStack: $Shared<string[]> | undefined = undefined;
  library: string;
  function = "OPENSSL_internal";
  reason: string;
  code: string;
  /** What has been reported after it */
  $later: $Shared<Reported[]> | null = null;

  constructor(message: string, library: string, reason: string, code: string) {
    super(message);
    this.library = library;
    this.reason = reason;
    this.code = code;
  }

  $isNameless(): void {}

  $eachOwn(visit): void {
    if (this.opensslErrorStack !== undefined) visit("opensslErrorStack", this.opensslErrorStack);
    visit("library", this.library);
    visit("function", this.function);
    visit("reason", this.reason);
    visit("code", this.code);
  }
}

export function reported(library: i32, number: number, reason: string): Reported {
  const both = LIBRARIES.get(library)!, cut = both.indexOf("_") + 1, from = both.slice(cut) + " routines";
  return new Reported("error:" + ((library << 24) | number).toString(16).padStart(8, "0") + ":" + from + ":OPENSSL_internal:" + reason, from, reason, "ERR_OSSL_" + both.slice(0, cut) + asciiUpper(reason)!.$$replaceAll(" ", "_"));
}

/** The last comes first. */
function stacked(e: Reported, later: Reported[], message: string = e.message): Reported {
  const made = new Reported(message, e.library, e.reason, e.code);
  made.opensslErrorStack = [...later, e].map(it => it.message);
  return made;
}

function piled(all: Reported[]): Reported {
  const last = all[all.length - 1];
  last.$later = all.slice(0, -1);
  return last;
}

function laterThan(e: Reported): Reported[] {
  return e.$later?.slice() ?? [];
}

function laterInPkcs8(e: Reported): Reported[] {
  return e.$later !== null || e.library === "public key routines" ? [reported(19, 104, "DECODE_ERROR"), ...laterThan(e)] : [];
}

export function isUnsupported(): Reported {
  return reported(6, 128, "UNSUPPORTED_ALGORITHM");
}

function isUnreadable(): Reported {
  return reported(6, 102, "DECODE_ERROR");
}

function isMalformed(): Reported {
  return reported(12, 109, "DECODE_ERROR");
}

export function hasNoStart(): Reported {
  return stacked(reported(9, 110, "NO_START_LINE"), []);
}

export function isBadCurve(): Error {
  return new $CodedTypeError("ERR_CRYPTO_INVALID_CURVE", "Invalid EC curve name");
}

function refused(form: string, kind: string, why: string): Reported {
  if (why === "unknown") return isUnsupported();
  if (form === "PRIVATE KEY" && kind === "rsa" && why !== "around") return piled([isUnreadable(), reported(4, 100, "BAD_ENCODING"), reported(4, 100, "BAD_ENCODING")]);
  if (kind !== "ec" || why === "around" || (why === "malformed" && form === "PUBLIC KEY")) return isUnreadable();
  const all = why.split(" ").map(it => (it === "malformed" ? "DECODE_ERROR" : it)).map(it => (OF_POINTS.includes(it) ? reported(15, Number(OF_POINTS[OF_POINTS.indexOf(it) + 1]), it) : reported(3, 102, it)));
  return piled(form === "PUBLIC KEY" ? all : [isUnreadable(), ...all]);
}

// ── DER ──

const EMPTY = Buffer.alloc(0), scraps: Buffer[] = [];

function scrap(bytes: Buffer): Buffer {
  scraps.push(bytes);
  return bytes;
}

/** What has been made on the way is wiped. */
function tidy<T>(work: () => T): T {
  const before = scraps.length;
  try {
    return work();
  } finally {
    for (const it of scraps.splice(before)) it.fill(0);
  }
}

function der(tag: number, ...parts: Buffer[]): Buffer {
  const n = parts.reduce((sum: number, it) => sum + it.length, 0);
  return scrap(Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 129, n] : [tag, 130, n >> 8, n & 255]), ...parts]));
}

class Element {
  constructor(
    readonly tag: number,
    readonly whole: Buffer,
    readonly body: Buffer,
  ) {}

  inside(): Element[] {
    return elements(this.body, Infinity);
  }
}

function elements(bytes: Buffer, most: number): Element[] {
  const all: Element[] = [], byteAt = (i: number): number => bytes.at(i) ?? NaN;
  for (let at: number = 0; at < bytes.length && all.length < most; ) {
    let size = at + 1;
    if ((byteAt(at) & 31) === 31) while (byteAt(size++) >= 128);
    const extra = byteAt(size) > 128 ? byteAt(size) - 128 : 0, start = size + 1 + extra;
    if (extra > 4 || start > bytes.length) throw isMalformed();
    const end = start + (extra > 0 ? bytes.readUIntBE(size + 1, extra) : byteAt(size));
    if (end > bytes.length) throw isMalformed();
    all.push(new Element(byteAt(at), bytes.subarray(at, end), bytes.subarray(start, end)));
    at = end;
  }
  return all;
}

/** What should be there is not. Nobody has reported that. */
class Missing extends Error {}

function nth(all: Element[], i: int): Element {
  const found = all.at(i);
  if (found === undefined) throw new Missing();
  return found;
}

function first(bytes: Buffer): Element {
  return nth(elements(bytes, 1), 0);
}

function stripped(bytes: Buffer): Buffer {
  let at = 0;
  while (at + 1 < bytes.length && bytes.at(at) === 0) at++;
  return bytes.subarray(at);
}

function integer(bytes: Buffer): Buffer {
  const n = stripped(bytes);
  return der(2, Buffer.alloc((n.at(0) ?? 0) >> 7), n);
}

function small(n: number): Buffer {
  return der(2, Buffer.from([n]));
}

function id(hex: string): Buffer {
  return der(6, Buffer.from(hex, "hex"));
}

function bits(bytes: Buffer): Buffer {
  return der(3, Buffer.alloc(1), bytes);
}

export function bitsIn(bytes: Buffer): number {
  const n = stripped(bytes);
  return Math.max(n.length * 8 + 24 - Math.clz32(n.at(0) ?? 0), 1);
}

const KINDS = ["", "rsa", "ec", "ed25519", "x25519"], IDS = ["", "2a864886f70d010101", "2a8648ce3d0201", "2b6570", "2b656e"];
const SIZES = [224, 256, 384, 521], CURVES = ["secp224r1", "prime256v1", "secp384r1", "secp521r1"], CURVE_IDS = ["2b81040021", "2a8648ce3d030107", "2b81040022", "2b81040023"];

/** 0 if there is none */
export function curveNamed(name: string): number {
  return SIZES.find((size, i) => name === CURVES[i] || name === "P-" + size) ?? 0;
}

export function nameOfCurve(size: number): string {
  return CURVES[SIZES.indexOf(size)];
}

export class Key {
  readonly type: string;
  readonly kind: string;
  readonly curve: number;
  /** Or the modulus */
  readonly point: Buffer;
  readonly exponent: Buffer;
  pointAsRead: Buffer | null;

  constructor(
    readonly known: PublicKey,
    readonly whole: PrivateKey | null,
  ) {
    this.type = whole === null ? "public" : "private";
    this.kind = KINDS[known.kind];
    this.curve = known.curveBits;
    this.pointAsRead = this.point = Buffer.$of(known.bytes.slice());
    this.exponent = Buffer.$of(known.exponent.slice());
  }

  publicHalf(): Key {
    return this.whole === null ? this : new Key(this.known, null);
  }

  secret(): Buffer {
    return scrap(Buffer.$of(declassify(this.whole!.secret).slice()));
  }
}

let fault = "";

function orNull(read: () => Key | null): Key | null {
  try {
    fault = "malformed";
    return read();
  } catch (e) {
    if (!(e instanceof Malformed)) throw e;
    fault = e.message;
    return null;
  }
}

function held(key: PrivateKey): Key {
  return new Key(key.publicKey, key);
}

function usable(key: PublicKey): Key | null {
  if (key.kind === KeyKind.Unknown || (key.kind === KeyKind.Rsa && key.rsa() === null)) return null;
  const curve = curveOf(key.curveBits);
  return new Key(curve === null ? key : new PublicKey(KeyKind.Ec, curve.bits, curve.checked(key.bytes) ?? malformed(keys.faultsOf(key.bytes, curve)), NOTHING), null);
}

function readPrivate(bytes: Buffer): Key | null {
  return orNull(() => held(PrivateKey.from(conceal(bytes.$items.slice()))));
}

function readPublic(bytes: Buffer, isPkcs1: boolean): Key | null {
  const copy: Bytes = bytes.$items.slice();
  return orNull(() => usable(isPkcs1 ? PublicKey.fromPkcs1(copy) : PublicKey.from(copy)));
}

function algorithmOf(kind: string, curve: number): Buffer {
  return der(48, id(IDS[KINDS.indexOf(kind)]), kind === "rsa" ? der(5) : kind === "ec" ? id(CURVE_IDS[SIZES.indexOf(curve)]) : EMPTY);
}

function spelled(key: Key, type: string): Buffer {
  if (key.type === "public") {
    const inner = key.kind === "rsa" ? der(48, integer(key.point), integer(key.exponent)) : key.point;
    return type === "pkcs1" ? inner : der(48, algorithmOf(key.kind, key.curve), bits(inner));
  }
  const secret = key.secret(), point = key.pointAsRead, sec1 = (named: Buffer): Buffer => der(48, small(1), der(4, secret), named, point === null ? EMPTY : der(0xa1, bits(point)));
  if (type === "sec1") return sec1(der(0xa0, id(CURVE_IDS[SIZES.indexOf(key.curve)])));
  if (type === "pkcs1") return secret;
  return der(48, small(0), algorithmOf(key.kind, key.curve), der(4, key.kind === "ec" ? sec1(EMPTY) : key.kind === "rsa" ? secret : der(4, secret)));
}

export function derOf(key: Key, type: string): Buffer {
  return tidy(() => Buffer.from(spelled(key, type)));
}

function kindIn(parts: Element[], isPrivate: boolean): string {
  const about = nth(parts, isPrivate ? 1 : 0).inside(), which = nth(about, 0).body.toString("hex"), parameters = about.at(1), kind = KINDS.at(IDS.indexOf(which))!;
  if (isPrivate && about.length > 2) throw isMalformed();
  if (isPrivate && parts.length > (parts.at(3)?.tag === 0xa0 ? 4 : 3) && parts[0].body.at(0) === 0) throw reported(12, 168, "SEQUENCE_LENGTH_MISMATCH");
  check(which !== "2a8648ce380401" && !which.startsWith("60864801650304"));
  if (IDS.indexOf(which) < 1 || (kind === "ec" && parameters?.tag === 6 && !CURVE_IDS.includes(parameters!.body.toString("hex")))) throw isUnsupported();
  if (kind === "ec" && !isPrivate && parameters?.tag !== 6) throw piled([isUnreadable(), reported(15, 128, "DECODE_ERROR")]);
  return kind;
}

/** `form` is as in the labels of PEM. */
function fromDer(form: string, bytes: Buffer): Key {
  const isPrivate = form.endsWith("PRIVATE KEY"), known = form.endsWith("PUBLIC KEY") ? readPublic(bytes, form === "RSA PUBLIC KEY") : null;
  if (known !== null) return known;
  const { whole } = first(bytes), parts = first(whole).inside();
  if (form === "CERTIFICATE") {
    const signed = nth(parts, 0).inside();
    return fromDer("PUBLIC KEY", nth(signed, nth(signed, 0).tag === 0xa0 ? 6 : 5).whole);
  }
  const kind = form === "PRIVATE KEY" || form === "PUBLIC KEY" ? kindIn(parts, isPrivate) : "", key = isPrivate ? readPrivate(whole) : readPublic(whole, form === "RSA PUBLIC KEY");
  if (key === null) throw refused(form, kind, fault);
  if (key.kind !== "ec" || !isPrivate) return key;
  const point = (form === "PRIVATE KEY" ? first(parts[2].body).inside() : parts).find(it => it.tag === 0xa1);
  key.pointAsRead = point === undefined ? null : Buffer.from(first(point.body).body.subarray(1));
  return key;
}

/** Null if it is none */
export function fromWholeDer(isPrivate: boolean, bytes: Buffer): Key | null {
  try {
    const key = fromDer(isPrivate ? "PRIVATE KEY" : "PUBLIC KEY", bytes);
    return key.kind === "rsa" || first(bytes).whole.length === bytes.length ? key : null;
  } catch {
    return null;
  }
}

// ── PEM ──

function needsPassphrase(): Error {
  return new $CodedTypeError("ERR_MISSING_PASSPHRASE", "Passphrase required for encrypted key");
}

/** What is wrong inside is followed by a report of what has read it. */
function fromBlock(label: string, bytes: Buffer): Key {
  try {
    return fromDer(label.endsWith("CERTIFICATE") ? "CERTIFICATE" : label, bytes);
  } catch (e) {
    const inner = e instanceof Reported && (label === "PRIVATE KEY" || e.library !== "ASN.1 encoding routines") ? e : label === "PRIVATE KEY" ? isMalformed() : isUnreadable();
    if (!label.endsWith("PRIVATE KEY")) throw stacked(inner, [reported(9, 110, "NO_START_LINE"), ...laterThan(inner)]);
    throw stacked(inner, [reported(9, 12, "ASN.1 encoding routines"), ...(label === "PRIVATE KEY" ? laterInPkcs8(inner) : laterThan(inner))]);
  }
}

function fromPem(text: Buffer, isPrivate: boolean): Key {
  const found = keys.blocksOf((text.toString("hex", 0, 3) === "efbbbf" ? text.subarray(3) : text).$items, isPrivate ? "PRIVATE KEY" : "", Infinity), labels = found.all.map(it => it.label);
  const open = [["PUBLIC KEY"], ["RSA PUBLIC KEY"], ["CERTIFICATE", "TRUSTED CERTIFICATE", "X509 CERTIFICATE"]].map(wanted => labels.findIndex(it => wanted.includes(it))).find(at => at >= 0 && found.all[at].head === "");
  const at = open ?? labels.findIndex(it => ["", "ENCRYPTED ", "RSA ", "EC ", "DSA "].some(start => it === start + "PRIVATE KEY")), why = found.trouble || "NO_START_LINE";
  const bytes = at < 0 ? EMPTY : scrap(Buffer.$of(found.all[at].der.slice())), head = at < 0 ? "" : found.all[at].head;
  found.wipe();
  if (at < 0) throw reported(9, Number(OF_PEM[OF_PEM.indexOf(why) + 1]), why);
  check(!labels[at].startsWith("DSA") && (head === "" || head.startsWith("Proc-Type: 4,ENCRYPTED")));
  if (head !== "" || labels[at].startsWith("ENC")) throw needsPassphrase();
  return fromBlock(labels[at], bytes);
}

function fromEither(bytes: Buffer, isPrivate: boolean, format: string, type: string): Key {
  if (format === "pem") return fromPem(bytes, isPrivate);
  if (type !== "pkcs1" && type !== "pkcs8") return fromDer(type === "sec1" ? "EC PRIVATE KEY" : "PUBLIC KEY", bytes);
  const parts = first(bytes).inside();
  if (type === "pkcs1") return fromDer(isPrivate || parts.length > 2 ? "RSA PRIVATE KEY" : "RSA PUBLIC KEY", bytes);
  if (nth(parts, 0).tag === 48) throw needsPassphrase();
  return fromDer("PRIVATE KEY", bytes);
}

export function read(bytes: Buffer, isPrivate: boolean, format: string, type: string): Key {
  try {
    return tidy(() => fromEither(bytes, isPrivate, format, type));
  } catch (e) {
    const told = e instanceof Reported ? e : null;
    if (told === null ? !(e instanceof Missing) : told.opensslErrorStack !== undefined) throw e;
    if (type === "pkcs8" && format === "der" && told !== null) throw stacked(told, laterInPkcs8(told));
    if (isPrivate || format === "pem" || type === "pkcs8" || type === "sec1") throw stacked(told ?? isMalformed(), []);
    const inner = told !== null && (told.$later !== null || told.library === "public key routines") ? told : type === "pkcs1" ? reported(4, 100, "BAD_ENCODING") : isUnreadable();
    throw stacked(inner, laterThan(inner), "Failed to read asymmetric key");
  }
}

function pemOf(key: Key, type: string): string {
  const label = (type === "pkcs1" ? "RSA " : type === "sec1" ? "EC " : "") + (key.type === "public" ? "PUBLIC KEY" : "PRIVATE KEY"), text = tidy(() => spelled(key, type).toString("base64"));
  let all = "-----BEGIN " + label + "-----\n";
  for (let at = 0; at < text.length; at += 64) all += text.slice(at, at + 64) + "\n";
  return all + "-----END " + label + "-----\n";
}

export function written(key: Key, format: string, type: string): unknown {
  return format === "jwk" ? jwkOf(key) : format === "der" ? derOf(key, type) : pemOf(key, type);
}

// ── JWK, and bare keys ──

const RSA_PARTS = ["n", "e", "d", "p", "q", "dp", "dq", "qi"];

function fillJwk(key: Key, made: Jwk): void {
  const secret = key.whole === null ? null : key.secret(), put = (name: string, bytes: Buffer): void => made.$set(name, bytes.toString("base64url")), size = key.point.length >> 1;
  made.$set("kty", key.kind === "rsa" ? "RSA" : key.kind === "ec" ? "EC" : "OKP");
  if (key.kind === "rsa") return (secret === null ? [key.point, key.exponent] : first(secret).inside().slice(1, 9).map(it => stripped(it.body))).forEach((it, i) => put(RSA_PARTS[i], it));
  if (key.curve === 224) throw new $CodedError("ERR_CRYPTO_JWK_UNSUPPORTED_CURVE", "Unsupported JWK EC curve: secp224r1.");
  if (key.kind === "ec") put("x", key.point.subarray(1, 1 + size)), put("y", key.point.subarray(1 + size)), made.$set("crv", "P-" + key.curve);
  else made.$set("crv", key.kind === "x25519" ? "X25519" : "Ed25519"), put("x", key.point);
  if (secret !== null) put("d", secret);
}

export function jwkOf(key: Key): Jwk {
  const made: Jwk = new $Record<unknown>();
  tidy(() => fillJwk(key, made));
  return made;
}

/** Null if it is none */
export function fromRaw(isPrivate: boolean, kind: string, curve: number, bytes: Buffer): Key | null {
  if (isPrivate && kind === "ec") return orNull(() => held(PrivateKey.onCurve(curveOf(curve | 0)!, conceal(bytes.$items.slice()))));
  return tidy(() => (isPrivate ? readPrivate(der(48, small(0), algorithmOf(kind, curve), der(4, der(4, bytes)))) : readPublic(der(48, algorithmOf(kind, curve), bits(bytes)), false)));
}

/** The members that are texts */
export type Members = Map<string, string>;

export function membersOf<T>(jwk: T): Members {
  const all: Members = new Map<string, string>();
  $eachProperty(jwk, (name, value) => void (typeof value === "string" && all.set(name, value)));
  return all;
}

function isBadJwk(text: string): Error {
  return new $CodedTypeError("ERR_CRYPTO_INVALID_JWK", text);
}

function madeOf(jwk: Members, kty: string): Key | null {
  const isPrivate = jwk.has("d"), crv = jwk.get("crv"), curve = curveNamed(crv ?? ""), size = (curve + 7) >> 3;
  const part = (name: string): Buffer => {
    const text = jwk.get(name);
    if (text === undefined) throw isBadJwk("Invalid JWK " + kty + " key");
    return scrap(Buffer.from(text, "base64url"));
  };
  if (kty === "RSA") {
    const numbers = RSA_PARTS.slice(0, isPrivate ? 8 : 2).map(name => integer(part(name)));
    return isPrivate ? readPrivate(der(48, small(0), ...numbers)) : readPublic(der(48, ...numbers), true);
  }
  if (crv !== undefined && kty === "EC" && curve === 0) throw isBadCurve();
  const kind = crv === undefined ? "" : kty === "EC" ? "ec" : crv === "Ed25519" ? "ed25519" : crv === "X25519" ? "x25519" : "";
  if (kind === "") return null;
  const sized = (name: string): Buffer => {
    const bytes = part(name), over = bytes.length - size;
    if (kind !== "ec" || over === 0) return bytes;
    if (over < 0) return scrap(Buffer.concat([Buffer.alloc(-over), bytes]));
    return bytes.subarray(0, over).equals(Buffer.alloc(over)) ? bytes.subarray(over) : bytes;
  };
  const point = kind === "ec" ? Buffer.concat([Buffer.from([4]), sized("x"), sized("y")]) : part("x"), key = fromRaw(isPrivate, kind, curve, isPrivate ? sized("d") : point);
  return key?.point.equals(point) === true ? key : null;
}

export function fromJwk(jwk: Members, isPrivate: boolean): Key {
  const kty = jwk.get("kty");
  if (kty === undefined) throw isBadJwk("Invalid JWK format");
  check(kty !== "AKP");
  if (!["RSA", "EC", "OKP"].includes(kty)) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The property 'key.kty' must be one of: 'RSA', 'EC', 'OKP', 'AKP'. Received " + $inspected(kty));
  const key = tidy(() => madeOf(jwk, kty));
  if (key === null) throw isBadJwk("Invalid JWK " + kty + " key");
  if (isPrivate && key.type === "public") throw isBadJwk("JWK does not contain private key material");
  return key;
}

export function generated(kind: string, size: number, exponent: Buffer): Key {
  if (kind === "ec") return held(PrivateKey.onCurve(curveOf(size | 0)!, curveOf(size | 0)!.generate()));
  if (kind !== "rsa") return held(PrivateKey.on25519(kind === "x25519" ? KeyKind.X25519 : KeyKind.Ed25519, randomSecret(32)));
  if (size < 512) throw size < 256 ? reported(6, 112, "INVALID_KEYBITS") : reported(4, 126, "KEY_SIZE_TOO_SMALL");
  check(size <= 16384 && bitsIn(exponent) <= 33);
  return held(PrivateKey.newRsa(size & -128, stripped(exponent).$items));
}

// ── what is done with them ──

export const enum Padding {
  Pkcs1 = 1,
  None = 3,
  Oaep = 4,
  Pss = 6,
}

export class Manner {
  constructor(
    readonly padding: number,
    readonly salt: number,
    readonly isPair: boolean,
  ) {}
}

/** Null unless it is PSS */
function saltFor(key: Key, how: Digest, { padding, salt }: Manner): number | null {
  if (key.kind === "x25519") throw reported(6, 125, "OPERATION_NOT_SUPPORTED_FOR_THIS_KEYTYPE");
  if (key.kind === "ec" && (how < Digest.Sha1 || how > Digest.Sha512)) throw reported(6, 111, "INVALID_DIGEST_TYPE");
  if (key.kind !== "rsa") return null;
  if (padding !== Padding.Pkcs1 && padding !== Padding.Pss) throw reported(6, 109, "ILLEGAL_OR_UNSUPPORTED_PADDING_MODE");
  if (padding === Padding.Pkcs1 && (how === Digest.Md4 || how >= Digest.Shake128)) throw reported(4, 142, "UNKNOWN_ALGORITHM_TYPE");
  if (padding === Padding.Pss && salt < -2) throw reported(6, 118, "INVALID_PSS_SALTLEN");
  return padding === Padding.Pkcs1 ? null : salt === -1 ? sizeOf(how) : salt;
}

function schemeFor(key: Key, how: Digest, salt: number | null): Scheme {
  return new Scheme(key.known.kind, how, salt !== null, how, (salt ?? 0) | 0);
}

/** What is signed in the place of the message */
export function essenceOf(key: Key, how: Digest, message: Uint8Array): Buffer {
  return Buffer.$of(key.kind === "ed25519" ? message.slice() : digestOf(how, message));
}

export function signed(key: Key, how: Digest, data: Buffer, manner: Manner): Buffer {
  const salt = saltFor(key, how, manner), length = salt === -2 ? Math.max(((bitsIn(key.point) + 6) >> 3) - sizeOf(how) - 2, -1) : salt === null ? null : Math.min(salt, 65535);
  const signature = key.whole!.signed(schemeFor(key, how, length), data.$items);
  if (signature === null) throw salt === null ? reported(4, 118, "DIGEST_TOO_BIG_FOR_RSA_KEY") : reported(4, 114, "DATA_TOO_LARGE_FOR_KEY_SIZE");
  const made: Bytes = signature;
  return Buffer.$of(manner.isPair && key.kind === "ec" ? keys.pairFrom(made, (key.curve + 7) >> 3)! : made.slice());
}

export function isCut(key: Key, signature: Buffer, manner: Manner): boolean {
  return manner.isPair && key.kind === "ec" && signature.length !== 2 * ((key.curve + 7) >> 3);
}

export function holds(key: Key, how: Digest, data: Buffer, signature: Buffer, manner: Manner): boolean {
  if (isCut(key, signature, manner)) return false;
  const salt = saltFor(key, how, manner), claimed: Bytes = manner.isPair && key.kind === "ec" ? keys.pairTo(signature.$items) : signature.$items.slice();
  return (salt ?? 0) <= 65535 && key.known.holds(schemeFor(key, how, salt), data.$items, claimed);
}

export function agreed(mine: Key, point: Buffer): Buffer | null {
  const shared = mine.whole!.agree(point.$items);
  return shared === null ? null : Buffer.$of(declassify(shared).slice());
}

function byPublic(key: Key, padding: number, how: Digest, mask: Digest, label: Buffer, data: Buffer, encrypts: boolean): Uint8Array | null {
  const rsa = key.known.rsa()!;
  if (padding === Padding.Oaep) return rsa.encryptOaep(how, mask, label.$items, data.$items);
  if (padding === Padding.Pkcs1 && encrypts) return rsa.encryptPkcs1(data.$items);
  if (!rsa.fits(data.$items)) return null;
  return padding === Padding.None ? declassify(rsa.apply(data.$items)).slice() : rsa.recover(data.$items);
}

function byPrivate(key: Key, padding: number, how: Digest, mask: Digest, label: Buffer, data: Buffer): Uint8Array | null {
  const rsa = key.whole!.rsa!;
  if (padding === Padding.Pkcs1) return rsa.signPlainly(data.$items);
  const made = padding === Padding.None ? rsa.apply(data.$items) : rsa.decryptOaep(how, mask, label.$items, data.$items);
  return made === null ? null : declassify(made).slice();
}

export function withRsa(key: Key, isPrivate: boolean, encrypts: boolean, padding: number, how: Digest, mask: Digest, label: Buffer, data: Buffer): Buffer {
  const made = isPrivate ? byPrivate(key, padding, how, mask, label, data) : byPublic(key, padding, how, mask, label, data, encrypts);
  if (made !== null) return Buffer.$of(made);
  if (!encrypts && data.length !== key.point.length) throw reported(4, 112, "DATA_LEN_NOT_EQUAL_TO_MOD_LEN");
  if (encrypts && (padding !== Padding.None || data.length > key.point.length)) throw isPrivate ? reported(4, 118, "DIGEST_TOO_BIG_FOR_RSA_KEY") : reported(4, 114, "DATA_TOO_LARGE_FOR_KEY_SIZE");
  if (data.length < key.point.length) throw reported(4, 116, "DATA_TOO_SMALL");
  if (data.compare(key.point) >= 0) throw reported(4, 115, "DATA_TOO_LARGE_FOR_MODULUS");
  throw isPrivate ? reported(4, 133, "OAEP_DECODING_ERROR") : reported(4, 107, "BLOCK_TYPE_IS_NOT_01");
}
