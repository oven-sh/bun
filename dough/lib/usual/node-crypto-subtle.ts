// The part of the Web Cryptography API that most programs use, as engine/host/js/webcrypto.js has it
import { Digest, hkdfExpand, hkdfExtract, pbkdf2, sizeOf } from "../../bun/crypto/hash.ts";
import type { Hidden } from "../../bun/crypto/bytes.ts";
import { macOf, sealed, Sealing } from "../../bun/crypto/labours.ts";
import { DOMException } from "./abort.ts";
import { Buffer } from "./bytes.ts";
import { $CodedTypeError } from "./coded.ts";
import { $areBytes, $bytesFrom, $timingSafeEqual } from "./digests.ts";
import { agreed, bitsIn, curveNamed, derOf, essenceOf, fromJwk, fromRaw, fromWholeDer, generated, holds, jwkOf, Key, Manner, Padding, signed, withRsa } from "./key-forms.ts";
import type { Jwk, Members } from "./key-forms.ts";
import { $asTask } from "./timers.ts";
import { $Uint8Array, ArrayBuffer } from "./typed.ts";

type Texts = $Shared<string[]>;

const NAMES = ["HMAC", "AES-GCM", "AES-CBC", "PBKDF2", "HKDF", "ECDSA", "ECDH", "Ed25519", "X25519", "RSASSA-PKCS1-v1_5", "RSA-PSS", "RSA-OAEP"];
const HASHES = ["SHA-1", "SHA-256", "SHA-384", "SHA-512"], USAGES = ["encrypt", "decrypt", "sign", "verify", "deriveKey", "deriveBits", "wrapKey", "unwrapKey"];
const SIGNS = ["sign", "verify"], DERIVES = ["deriveKey", "deriveBits"], CIPHERS = ["encrypt", "decrypt", "wrapKey", "unwrapKey"], NONE = Buffer.alloc(0);
const FAILED = "The operation failed for an operation-specific reason", UNFIT = "The requested operation is not valid for the provided key", UNSUPPORTED = "The algorithm is not supported";

declare function $isWrittenOver(name): boolean;

function hasPairs() {
  return $isWrittenOver("ECDSA") || $isWrittenOver("ECDH") || $isWrittenOver("Ed25519") || $isWrittenOver("X25519") || $isWrittenOver("RSASSA-PKCS1-v1_5") || $isWrittenOver("RSA-PSS") || $isWrittenOver("RSA-OAEP");
}

function failure(name: string, message: string): DOMException {
  return new DOMException(message, name);
}

function hasFailed(message: string = FAILED): DOMException {
  return failure("OperationError", message);
}

function isBadData(message: string = "Invalid keyData"): DOMException {
  return failure("DataError", message);
}

function named(given: string, among: string[]): string {
  const lower = asciiLower(given) ?? "", found = among.find(it => asciiLower(it) === lower);
  check(found !== undefined || !["aes-", "sha3", "sha-224", "chacha", "ml-", "rsa"].some(it => lower.startsWith(it)));
  if (found === undefined) throw failure("NotSupportedError", "Unrecognized algorithm name");
  check(hasPairs() || kindFor(found) === "");
  return found;
}

function takes(name: string, what: string): boolean {
  if (what === "importKey") return true;
  if (what === "generateKey" || what === "exportKey") return name !== "PBKDF2" && name !== "HKDF";
  if (what === "length") return ["HMAC", "AES-GCM", "AES-CBC", "PBKDF2", "HKDF"].includes(name);
  if (what === "deriveBits") return ["PBKDF2", "HKDF", "ECDH", "X25519"].includes(name);
  return (SIGNS.includes(what) ? ["HMAC", "ECDSA", "Ed25519", "RSASSA-PKCS1-v1_5", "RSA-PSS"] : ["AES-GCM", "AES-CBC", "RSA-OAEP"]).includes(name);
}

/** What has been said of an algorithm. What it needs and lacks traps. */
class Asked {
  hash = "";
  namedCurve = "";
  length: number | undefined = undefined;
  tagLength: number = 128;
  iterations: number = NaN;
  saltLength: number = NaN;
  modulusLength: number = NaN;
  iv: Buffer | null = null;
  salt: Buffer | null = null;
  info: Buffer | null = null;
  publicExponent: Buffer | null = null;
  additionalData: Buffer = NONE;
  label: Buffer = NONE;
  other: CryptoKey | null = null;

  constructor(readonly name: string) {}

  digest(): Digest {
    return [Digest.Sha1, Digest.Sha256, Digest.Sha384, Digest.Sha512][HASHES.indexOf(this.hash)];
  }
}

function source<T>(given: T): Buffer {
  if (!$areBytes(given)) throw new TypeError("Type error");
  return Buffer.$of($bytesFrom(given));
}

function count(given: number, most: number): number {
  check(Number.isInteger(given) && given >= 0 && given <= most);
  return given;
}

function nameIn<T>(given: T): string {
  return $asMade(given, (it): string => (typeof it === "string" ? it : it.name));
}

function has(options, name) {
  return name in options && options[name] !== undefined;
}

function takeMembers(it, made: Asked): void {
  if (has(it, "hash")) made.hash = named(nameIn(it.hash), HASHES);
  if (has(it, "namedCurve")) made.namedCurve = it.namedCurve;
  if (has(it, "length")) made.length = count(it.length, 4294967295);
  if (has(it, "tagLength")) made.tagLength = count(it.tagLength, 255);
  if (has(it, "iterations")) made.iterations = count(it.iterations, 4294967295);
  if (has(it, "saltLength")) made.saltLength = count(it.saltLength, 4294967295);
  if (has(it, "modulusLength")) made.modulusLength = count(it.modulusLength, 4294967295);
  if (has(it, "iv")) made.iv = source(it.iv);
  if (has(it, "salt")) made.salt = source(it.salt);
  if (has(it, "info")) made.info = source(it.info);
  if (has(it, "publicExponent")) made.publicExponent = source(it.publicExponent);
  if (has(it, "additionalData")) made.additionalData = source(it.additionalData);
  if (has(it, "label")) made.label = source(it.label);
  if (has(it, "public")) made.other = it.public;
}

function asked<T>(given: T, what: string): Asked {
  if ($isDynamic(given) || $kindOf(given) === $Kind.Record) $leaveClosed("What is asked of this algorithm is not known");
  const made = new Asked(named(nameIn(given), NAMES));
  if (!takes(made.name, what)) throw failure("NotSupportedError", "Unrecognized algorithm name");
  $asMade(given, it => void (typeof it === "string" || takeMembers(it, made)));
  return made;
}

function usagesIn(given): Texts {
  const all: string[] = [...given];
  check(all.every(it => USAGES.includes(it)));
  return USAGES.filter(it => all.includes(it));
}

export class CryptoKey {
  #shown: Jwk | null = null;
  #listed: Texts | null = null;

  constructor(
    readonly $pair: Key | null,
    readonly $bytes: Buffer,
    readonly $about: Asked,
    readonly $mayLeave: boolean,
    readonly $usages: Texts,
  ) {}

  private $hasMore(): void {}

  get type(): string {
    return this.$pair?.type ?? "secret";
  }

  get extractable(): boolean {
    return this.$mayLeave;
  }

  #describe(): Jwk {
    const made: Jwk = new $Record<unknown>(), hash: Jwk = new $Record<unknown>(), { name } = this.$about, key = this.$pair;
    hash.$set("name", this.$about.hash);
    made.$set("name", name);
    if (key?.kind === "rsa") made.$set("modulusLength", bitsIn(key!.point)), made.$set("publicExponent", $Uint8Array.$of(key!.exponent.$items.slice()));
    if (key?.kind === "rsa" || name === "HMAC") made.$set("hash", hash);
    if (key?.kind === "ec") made.$set("namedCurve", this.$about.namedCurve);
    if (name === "HMAC" || name.startsWith("AES")) made.$set("length", this.$bytes.length * 8);
    return made;
  }

  get algorithm(): Jwk {
    return (this.#shown ??= this.#describe());
  }

  get usages(): Texts {
    return (this.#listed ??= this.$usages.slice());
  }

  $cloned(): CryptoKey {
    return new CryptoKey(this.$pair, this.$bytes, this.$about, this.$mayLeave, this.$usages);
  }

  get [Symbol.toStringTag](): string {
    return "CryptoKey";
  }
}

export type CryptoKeyPair = $Shared<{ privateKey: CryptoKey; publicKey: CryptoKey }>;

function allow(usages: string[], allowed: string[], name: string, article: string = ["HKDF", "PBKDF2", "RSA"].includes(name) ? "a " : "an "): void {
  if (usages.some(it => !allowed.includes(it))) throw failure("SyntaxError", "Unsupported key usage for " + article + name + " key");
}

function kindFor(name: string): string {
  return name.startsWith("RSA") ? "rsa" : name.startsWith("EC") ? "ec" : name.endsWith("25519") ? asciiLower(name)! : "";
}

function usagesFor(name: string, isPrivate: boolean): string[] {
  if (name === "RSA-OAEP") return isPrivate ? ["decrypt", "unwrapKey"] : ["encrypt", "wrapKey"];
  return name === "ECDH" || name === "X25519" ? (isPrivate ? DERIVES.slice() : []) : [isPrivate ? "sign" : "verify"];
}

function algFor({ name, hash }: Asked, size: number): string | undefined {
  if (name.startsWith("AES")) return "A" + size * 8 + name.slice(4);
  if (name === "RSA-OAEP") return hash === "SHA-1" ? name : name + hash.slice(3);
  return name === "Ed25519" ? name : name === "HMAC" ? "HS" + hash.slice(4) : name === "RSA-PSS" ? "PS" + hash.slice(4) : name.startsWith("RSA") ? "RS" + hash.slice(4) : undefined;
}

// ── keys that come in ──

class Written {
  readonly members: Members = new Map<string, string>();
  operations: Texts | null = null;
  mayLeave: boolean | undefined = undefined;
}

function writtenIn<T>(given: T): Written {
  const made = new Written();
  $eachProperty(given, (name, value) => {
    if (value === undefined) return;
    if (name === "ext") made.mayLeave = !!value;
    else if (name === "key_ops") made.operations = $textOf(value).split(",").filter(it => it !== "");
    else made.members.set(name, $textOf(value));
  });
  check(!made.members.has("oth"));
  return made;
}

function checkUse(jwk: Written, use: string, usages: string[]): void {
  if (usages.length > 0 && (jwk.members.get("use") ?? use) !== use) throw isBadData('Invalid JWK "use" Parameter');
}

function checkAlg(jwk: Written, ...wanted: (string | undefined)[]): void {
  if (jwk.members.has("alg") && wanted[0] !== undefined && !wanted.includes(jwk.members.get("alg"))) throw isBadData('JWK "alg" does not match the requested algorithm');
}

function faultIn(jwk: Written, kty: string, mayLeave: boolean, usages: string[]): string {
  const all = jwk.operations;
  if (jwk.members.get("kty") !== kty) return jwk.members.has("kty") ? 'Invalid JWK "kty" Parameter' : "Invalid keyData";
  if (all !== null && new Set<string>(all).size < all.length) return "Duplicate key operation";
  if (all !== null && usages.some(it => !all.includes(it))) return "Key operations and usage mismatch";
  return jwk.mayLeave === false && mayLeave ? 'JWK "ext" Parameter and extractable mismatch' : "";
}

function isBase64(text: string): boolean {
  const end = text.includes("=") ? text.indexOf("=") : text.length;
  return end % 4 !== 1 && [...text].every((c, i) => (i < end ? (c >= "0" && c <= "9") || (c >= "A" && c <= "Z") || (c >= "a" && c <= "z") || c === "_" || c === "-" : c === "="));
}

function cannotImport(name: string, format: string): DOMException {
  return failure("NotSupportedError", format === "raw" ? "Unable to import " + name + " using raw format" : UNSUPPORTED);
}

function secretIn(jwk: Written, about: Asked, use: string, mayLeave: boolean, usages: string[]): Buffer {
  const fault = faultIn(jwk, "oct", mayLeave, usages), text = jwk.members.get("k");
  if (jwk.members.get("kty") === "oct") checkUse(jwk, use, usages);
  if (fault !== "" || text === undefined) throw isBadData(fault || undefined);
  const bytes = isBase64(text) ? Buffer.from(text, "base64url") : NONE;
  checkAlg(jwk, algFor(about, bytes.length));
  return bytes;
}

function orNone(read: () => Buffer): Buffer {
  try {
    return read();
  } catch {
    return NONE;
  }
}

function secretKey(format: string, data: Buffer | Written, about: Asked, mayLeave: boolean, usages: Texts): CryptoKey {
  const { name, length } = about, stretches = name === "PBKDF2" || name === "HKDF";
  if (stretches && format !== "raw") throw cannotImport(name, format);
  allow(usages, stretches ? DERIVES : name === "HMAC" ? SIGNS : CIPHERS, name.startsWith("AES") ? "AES" : name, name === "HMAC" ? "" : undefined);
  if (stretches && mayLeave) throw failure("SyntaxError", name + " keys are not extractable");
  if (name === "HMAC" && length === 0) throw isBadData("HmacImportParams.length cannot be 0");
  if (name === "HMAC" && (length ?? 0) % 8 > 0) throw failure("NotSupportedError", "Unsupported HmacImportParams.length");
  if (format !== "raw" && format !== "jwk") throw cannotImport(name, format);
  const bytes = data instanceof Buffer ? data : name === "HMAC" ? secretIn(data, about, "sig", mayLeave, usages) : orNone(() => secretIn(data, about, "enc", mayLeave, usages));
  if (name.startsWith("AES") && ![16, 24, 32].includes(bytes.length)) throw isBadData("Data provided to an operation does not meet requirements");
  if (name === "HMAC" && bytes.length === 0) throw isBadData("Zero-length key is not supported");
  if (name === "HMAC" && (length ?? bytes.length * 8) !== bytes.length * 8) throw isBadData("Invalid key length");
  check(name !== "HMAC" || about.hash !== "");
  return new CryptoKey(null, bytes, about, mayLeave, usages);
}

function checkPair(jwk: Written, about: Asked, kind: string, mayLeave: boolean, usages: string[]): void {
  const { name } = about, kty = kind === "rsa" ? "RSA" : kind === "ec" ? "EC" : "OKP", crv = jwk.members.get("crv"), signs = usagesFor(name, true)[0] === "sign";
  const alg = name !== "ECDSA" ? algFor(about, 0) : crv === "P-256" ? "ES256" : crv === "P-384" ? "ES384" : crv === "P-521" ? "ES512" : undefined, also = kind === "ed25519" ? "EdDSA" : alg;
  checkUse(jwk, signs ? "sig" : "enc", usages);
  if (kty !== "EC") checkAlg(jwk, alg, also);
  if (kty !== "RSA" && crv === undefined) throw isBadData();
  if (kty === "EC" && crv !== about.namedCurve) throw isBadData('JWK "crv" does not match the requested algorithm');
  if (kty === "OKP" && crv !== name) throw isBadData('JWK "crv" Parameter and algorithm name mismatch');
  checkAlg(jwk, alg, also);
  if (faultIn(jwk, kty, mayLeave, usages) !== "") throw isBadData();
  if ((kty === "RSA" ? ["n", "e", "d", "p", "q", "dp", "dq", "qi"] : ["x", "y", "d"]).some(part => jwk.members.get(part) === "" || (kty !== "OKP" && !isBase64(jwk.members.get(part) ?? "")))) throw isBadData();
  check(kind !== "ed25519" || (jwk.members.get("d") ?? "").length < 80);
}

function fromWritten(jwk: Written): Key | null {
  try {
    return fromJwk(jwk.members, false);
  } catch {
    return null;
  }
}

function isUsualCurve(name: string): boolean {
  return ["P-256", "P-384", "P-521"].includes(name);
}

function halfOfPair(format: string, data: Buffer | Written, about: Asked, mayLeave: boolean, usages: Texts): CryptoKey {
  const { name } = about, kind = kindFor(name), isPrivate = format === "pkcs8" || (data instanceof Written && data.members.has("d"));
  check(kind === "rsa" ? about.hash !== "" : kind !== "ec" || about.namedCurve !== "");
  if (format === "raw" && kind === "rsa") throw cannotImport(name, format);
  allow(usages, usagesFor(name, isPrivate), name);
  if (data instanceof Written) checkPair(data, about, kind, mayLeave, usages);
  if (kind === "ec" && !isUsualCurve(about.namedCurve)) throw isBadData();
  const key = data instanceof Written ? fromWritten(data) : format === "raw" ? fromRaw(false, kind, curveNamed(about.namedCurve), data) : fromWholeDer(isPrivate, data);
  if (key === null) throw isBadData();
  if (key.kind !== kind) throw isBadData("Invalid key type");
  if (kind === "ec" && key.curve !== curveNamed(about.namedCurve)) throw isBadData("Named curve mismatch");
  return new CryptoKey(key, NONE, about, mayLeave, usages);
}

function imported(format: string, data: Buffer | Written, about: Asked, mayLeave: boolean, usages: Texts): CryptoKey {
  const key = !hasPairs() || kindFor(about.name) === "" ? secretKey(format, data, about, mayLeave, usages) : halfOfPair(format, data, about, mayLeave, usages);
  if (key.type === "private" && data instanceof Buffer) data.fill(0);
  if (key.type !== "public" && usages.length === 0) throw failure("SyntaxError", "Usages cannot be empty when importing a " + key.type + " key.");
  return key;
}

function bufferOf(bytes: Buffer): ArrayBuffer {
  return $Uint8Array.$of(bytes.$items.slice()).buffer;
}

function asJwk(key: CryptoKey): Jwk {
  const all: Jwk = !hasPairs() || key.$pair === null ? new $Record<unknown>() : jwkOf(key.$pair), made: Jwk = new $Record<unknown>(), alg = algFor(key.$about, key.$bytes.length), usages: Texts = key.$usages.slice();
  if (key.$pair === null) all.$set("kty", "oct"), all.$set("k", key.$bytes.toString("base64url"));
  all.$set("key_ops", usages);
  all.$set("ext", true);
  if (alg !== undefined) all.$set("alg", alg);
  for (const name of Object.keys(all).sort()) made.$set(name, all.$own(name));
  return made;
}

function exported(format: string, key: CryptoKey): unknown {
  const pair = key.$pair;
  if (!takes(key.$about.name, "exportKey")) throw failure("NotSupportedError", "The operation is not supported.");
  if (!key.$mayLeave) throw failure("InvalidAccessError", "key is not extractable");
  if (format === "jwk") return asJwk(key);
  if (hasPairs() && pair !== null && format === (pair.type === "public" ? "spki" : "pkcs8")) return bufferOf(derOf(pair, ""));
  if (format === "raw" && key.type !== "private" && pair?.kind !== "rsa") return bufferOf(pair?.point ?? key.$bytes);
  throw pair === null || (format === "raw" && pair.kind === "rsa") ? failure("NotSupportedError", UNSUPPORTED) : failure("InvalidAccessError", UNFIT);
}

// ── new keys ──

function lengthFor({ name, hash, length }: Asked, complaint: string): number | null {
  if (name === "PBKDF2" || name === "HKDF") return null;
  check(name === "HMAC" ? hash !== "" : length !== undefined);
  if (name !== "HMAC" && ![128, 192, 256].includes(length!)) throw hasFailed(complaint);
  if (length === 0) throw new TypeError(complaint);
  return length ?? (hash === "SHA-384" || hash === "SHA-512" ? 1024 : 512);
}

function isWithoutUse(): DOMException {
  return failure("SyntaxError", "Usages cannot be empty when creating a key.");
}

function newSecret(about: Asked, mayLeave: boolean, usages: Texts): CryptoKey {
  allow(usages, about.name === "HMAC" ? SIGNS : CIPHERS, about.name === "HMAC" ? about.name : "AES");
  if (about.name === "HMAC" && (about.length === 0 || (about.length ?? 0) % 8 > 0)) throw hasFailed();
  const bytes = Buffer.alloc(lengthFor(about, FAILED)! / 8);
  fillRandomly(bytes.$items);
  if (usages.length === 0) throw isWithoutUse();
  return new CryptoKey(null, bytes, about, mayLeave, usages);
}

function newPair(about: Asked, mayLeave: boolean, usages: Texts): CryptoKeyPair {
  const kind = kindFor(about.name), forPublic = usagesFor(about.name, false), forPrivate = usagesFor(about.name, true), exponent = about.publicExponent ?? NONE;
  check(kind === "rsa" ? about.hash !== "" && about.publicExponent !== null && about.modulusLength >= 0 : kind !== "ec" || about.namedCurve !== "");
  if (kind !== "rsa" && usages.some(it => !forPublic.includes(it) && !forPrivate.includes(it))) throw failure("SyntaxError", "A required parameter was missing or out-of-range");
  allow(usages, [...forPublic, ...forPrivate], "RSA");
  if (kind === "rsa" && (bitsIn(exponent) < 2 || (exponent.at(-1)! & 1) === 0 || about.modulusLength < 512 || about.modulusLength > 16384)) throw hasFailed();
  if (kind === "ec" && !isUsualCurve(about.namedCurve)) throw failure("NotSupportedError", UNSUPPORTED);
  if (!usages.some(it => forPrivate.includes(it))) throw isWithoutUse();
  const key = generated(kind, kind === "rsa" ? about.modulusLength : curveNamed(about.namedCurve), exponent);
  return { privateKey: new CryptoKey(key, NONE, about, mayLeave, usages.filter(it => forPrivate.includes(it))), publicKey: new CryptoKey(key.publicHalf(), NONE, about, true, usages.filter(it => forPublic.includes(it))) };
}

// ── the operations ──

function permitted(key: CryptoKey, about: Asked, usage: string): void {
  if (key.$about.name !== about.name) throw failure("InvalidAccessError", "Key algorithm mismatch");
  if (!key.$usages.includes(usage)) throw failure("InvalidAccessError", "Unable to use this key to " + usage);
}

/** What fails below has failed for a reason of its own. */
function operation<T>(work: () => T): T {
  try {
    return work();
  } catch (e) {
    throw e instanceof DOMException ? e : hasFailed();
  }
}

function coded(decrypts: boolean, about: Asked, key: CryptoKey, data: Buffer): Buffer {
  if (hasPairs() && key.$pair !== null) return withRsa(key.$pair, decrypts, !decrypts, Padding.Oaep, key.$about.digest(), key.$about.digest(), about.label, data);
  const iv = about.iv!, { tagLength } = about, isCbc = about.name === "AES-CBC";
  if (isCbc && iv.length !== 16) throw hasFailed("algorithm.iv must contain exactly 16 bytes");
  if (!isCbc && ![32, 64, 96, 104, 112, 120, 128].includes(tagLength)) throw hasFailed(tagLength + " is not a valid AES-GCM tag length");
  if (iv.length === 0 || (!isCbc && decrypts && data.length < tagLength >> 3)) throw hasFailed();
  const made = sealed(isCbc ? Sealing.Cbc : Sealing.Gcm, decrypts, key.$bytes.$items, iv.$items, (isCbc ? NONE : about.additionalData).$items, data.$items, isCbc ? 0 : tagLength >> 3);
  if (made === null) throw hasFailed();
  return Buffer.$of(made);
}

function digestFor(about: Asked, key: CryptoKey): Digest {
  return about.name === "Ed25519" ? Digest.Sha512 : (about.name === "ECDSA" ? about : key.$about).digest();
}

function mannerFor({ name, saltLength }: Asked): Manner {
  check(name !== "RSA-PSS" || saltLength >= 0);
  return new Manner(name === "RSA-PSS" ? Padding.Pss : Padding.Pkcs1, saltLength, true);
}

function signatureOf(about: Asked, key: CryptoKey, data: Buffer): Buffer {
  const pair = key.$pair, how = digestFor(about, key);
  return !hasPairs() || pair === null ? Buffer.$of(macOf(how, key.$bytes.$items, data.$items)) : signed(pair, how, essenceOf(pair, how, data.$items), mannerFor(about));
}

function isSignature(about: Asked, key: CryptoKey, claimed: Buffer, data: Buffer): boolean {
  const pair = key.$pair, how = digestFor(about, key);
  if (hasPairs() && pair !== null) return holds(pair, how, essenceOf(pair, how, data.$items), claimed, mannerFor(about));
  const made = signatureOf(about, key, data);
  return made.length === claimed.length && $timingSafeEqual(made, claimed);
}

function shared(about: Asked, key: CryptoKey, length: number | null): Buffer {
  const other = about.other!;
  if (other.type !== "public") throw failure("InvalidAccessError", UNFIT);
  if (other.$about.name !== key.$about.name) throw failure("InvalidAccessError", "key algorithm mismatch");
  if (other.$about.namedCurve !== key.$about.namedCurve) throw failure("InvalidAccessError", "Named curve mismatch");
  const all = agreed(key.$pair!, other.$pair!.point);
  if (all === null) throw hasFailed();
  if (length === null) return all;
  if (length > all.length * 8) throw hasFailed("derived bit length is too small");
  const part = all.subarray(0, (length + 7) >> 3);
  if (length % 8 !== 0) part.writeUInt8(part.at(-1)! & (255 << (8 - (length % 8))) & 255, part.length - 1);
  return part;
}

function derived(about: Asked, key: CryptoKey, length: number | null): Buffer {
  if (hasPairs() && key.$pair !== null) return shared(about, key, length);
  const how = about.digest(), salt = about.salt!;
  if (length === null) throw hasFailed("length cannot be null");
  if (length % 8 !== 0) throw hasFailed("length must be a multiple of 8");
  check(length / 8 <= (about.name === "HKDF" ? 255 * sizeOf(how) : 2147483647));
  const out: Hidden = new Uint8Array((length / 8) | 0);
  if (about.name === "HKDF") {
    if (about.info!.length > 1024) throw hasFailed("algorithm.info must be at most 1024 bytes");
    hkdfExpand(how, hkdfExtract(how, salt.$items, key.$bytes.$items), about.info!.$items, out);
  } else {
    if (about.iterations === 0) throw hasFailed();
    check(about.iterations > 0);
    pbkdf2(how, key.$bytes.$items, salt.$items, Math.trunc(about.iterations), out);
  }
  return Buffer.$of(declassify(out).slice());
}

function mustDerive(key: CryptoKey, about: Asked, usage: string): void {
  if (!key.$usages.includes(usage)) throw failure("InvalidAccessError", "baseKey does not have " + usage + " usage");
  permitted(key, about, usage);
}

function known(given) {
  return $isDynamic(given) ? (given as $Uint8Array | ArrayBuffer | Jwk) : given;
}

function formatFor(method: string, format: string): string {
  check(!format.startsWith("raw-"));
  if (!["raw", "pkcs8", "spki", "jwk"].includes(format)) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "Failed to execute '" + method + "' on 'SubtleCrypto': 1st argument '" + format + "' is not a valid enum value of type KeyFormat.");
  return format;
}

function promised<T extends Copy>(isQuick: boolean, work: () => T): Promise<T> {
  const made = new Promise<T>();
  try {
    const result = work();
    if (isQuick) made.$accept(result);
    else $asTask(() => made.$accept(result));
  } catch (e) {
    made.$fail(e);
  }
  return made;
}

function simple<T extends Copy>(what: string, algorithm, key: CryptoKey, a, b, run: (about: Asked, a: Buffer, b: Buffer) => T): Promise<T> {
  return promised(false, (): T => {
    const first = source(a), second = b === undefined ? NONE : source(b), about = asked(algorithm, what);
    permitted(key, about, what);
    return operation(() => run(about, first, second));
  });
}

export abstract class SubtleCrypto$keys {
  encrypt(algorithm, key: CryptoKey, data): Promise<ArrayBuffer> {
    return simple("encrypt", algorithm, key, data, undefined, (about, bytes) => bufferOf(coded(false, about, key, bytes)));
  }

  decrypt(algorithm, key: CryptoKey, data): Promise<ArrayBuffer> {
    return simple("decrypt", algorithm, key, data, undefined, (about, bytes) => bufferOf(coded(true, about, key, bytes)));
  }

  sign(algorithm, key: CryptoKey, data): Promise<ArrayBuffer> {
    return simple("sign", algorithm, key, data, undefined, (about, bytes) => bufferOf(signatureOf(about, key, bytes)));
  }

  verify(algorithm, key: CryptoKey, signature, data): Promise<boolean> {
    return simple("verify", algorithm, key, signature, data, (about, claimed, bytes) => isSignature(about, key, claimed, bytes));
  }

  generateKey(algorithm, extractable: boolean, usages): Promise<unknown> {
    return promised(true, (): unknown => {
      const all = usagesIn(usages), about = asked(algorithm, "generateKey");
      return !hasPairs() || kindFor(about.name) === "" ? newSecret(about, extractable, all) : newPair(about, extractable, all);
    });
  }

  deriveKey(algorithm, key: CryptoKey, kind, extractable: boolean, usages): Promise<CryptoKey> {
    return promised(false, (): CryptoKey => {
      const all = usagesIn(usages), how = asked(algorithm, "deriveBits"), target = asked(kind, "length");
      mustDerive(key, how, "deriveKey");
      const length = lengthFor(target, "Cannot get key length from derivedKeyType");
      return imported("raw", operation(() => derived(how, key, length)), target, extractable, all);
    });
  }

  deriveBits(algorithm, key: CryptoKey, length: number | null = null): Promise<ArrayBuffer> {
    return promised(false, (): ArrayBuffer => {
      const how = asked(algorithm, "deriveBits");
      mustDerive(key, how, "deriveBits");
      return bufferOf(operation(() => derived(how, key, length === null ? null : count(length, 4294967295))));
    });
  }

  importKey<T>(format: string, data: T, algorithm, extractable: boolean, usages): Promise<CryptoKey> {
    return promised(true, (): CryptoKey => {
      check((formatFor("importKey", format) === "jwk") !== $areBytes(data));
      const given = $asMade(known(data), (it): Buffer | Written => ($kindOf(it) === $Kind.Object || $kindOf(it) === $Kind.Record ? writtenIn(it) : source(it))), all = usagesIn(usages);
      return imported(format, given, asked(algorithm, "importKey"), extractable, all);
    });
  }

  exportKey(format: string, key: CryptoKey): Promise<unknown> {
    return promised(true, (): unknown => exported(formatFor("exportKey", format), key));
  }
}
