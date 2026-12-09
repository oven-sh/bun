import { Digest, Hash } from "../../bun/crypto/hash.ts";
import { curveOf } from "../../bun/crypto/weierstrass.ts";
import { $textIn, Buffer } from "./bytes.ts";
import { $CodedError, $CodedRangeError, $CodedTypeError, $isOutOfRange, $mustBe } from "./coded.ts";
import { $areBytes, $digestForKeys, $digestNamed, $encoded, $timingSafeEqual, $withBytes } from "./digests.ts";
import { $Gathering } from "./digesting.ts";
import { $inspected } from "./inspecting.ts";
import { agreed, bitsIn, curveNamed, derOf, essenceOf, fromJwk, fromRaw, generated, hasNoStart, holds, isBadCurve, isCut, isUnsupported, Key, Manner, membersOf, nameOfCurve, Padding, read, reported, signed, withRsa, written } from "./key-forms.ts";
import type { Jwk } from "./key-forms.ts";
import { $asTask } from "./timers.ts";
import { $Uint8Array, ArrayBuffer } from "./typed.ts";

function option(options, name) {
  return options != null && typeof options !== "string" && $kindOf(options) === $Kind.Object && name in options ? options[name] : undefined;
}

function mustBeKnown(options): void {
  if ($isDynamic(options) || $kindOf(options) === $Kind.Record) $leaveClosed("What is asked of this key is not known");
}

function bytesOf<T>(given: T, encoding: string | undefined): Buffer {
  return $withBytes(given, encoding === undefined || encoding === "buffer" ? "utf8" : encoding, bytes => Buffer.$of(bytes.slice()));
}

function isInvalid<T>(name: string, value: T): Error {
  return new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The property '" + name + "' is invalid. Received " + $inspected(value));
}

function isWrongType(type: string, wanted: string): Error {
  return new $CodedTypeError("ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE", "Invalid key object type " + type + ", expected " + wanted + ".");
}

function hasFailed(what: string): Error {
  return new $CodedError("ERR_CRYPTO_OPERATION_FAILED", what);
}

function called<A>(f, ...args: A): void {
  $calledLoosely(f, args);
}

function later(done, work): void {
  try {
    const result = work();
    $asTask(() => called(done, null, result));
  } catch (e) {
    $asTask(() => called(done, e, $vague(undefined)));
  }
}

class Encoding {
  constructor(
    readonly format: string,
    readonly type: string,
  ) {}
}

/** `kind` is empty for what is read. */
function encodingIn(options, kind: string, isPublic: boolean | undefined, prefix: string): Encoding {
  mustBeKnown(options);
  const format: string | undefined = option(options, "format") ?? (kind === "" ? "pem" : undefined), type: string | undefined = option(options, "type");
  check(format?.startsWith("raw") !== true);
  if (format !== "pem" && format !== "der" && format !== "jwk") throw isInvalid(prefix + "format", format);
  if (type !== undefined || ((kind !== "" || format === "der") && format !== "jwk")) {
    const misfit = kind === "" ? "" : type === "pkcs1" && kind !== "rsa" ? "RSA" : type === "sec1" && isPublic !== true && kind !== "ec" ? "EC" : "";
    if (misfit !== "") throw new $CodedError("ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS", "The selected key encoding " + type! + " can only be used for " + misfit + " keys.");
    if (type !== "pkcs1" && !(type === "spki" && isPublic !== false) && !((type === "pkcs8" || type === "sec1") && isPublic !== true)) throw isInvalid(prefix + "type", type);
  }
  return new Encoding(format, type ?? "");
}

type Details = $Shared<$Record<unknown>>;

export class KeyObject {
  constructor(
    readonly $pair: Key | null,
    private readonly $bytes: Buffer,
  ) {}

  private $hasMore(): void {}

  get type(): string {
    return this.$pair?.type ?? "secret";
  }

  get symmetricKeySize(): number | undefined {
    return this.$pair === null ? this.$bytes.length : undefined;
  }

  get asymmetricKeyType(): string | undefined {
    return this.$pair?.kind;
  }

  get asymmetricKeyDetails(): Details | undefined {
    const key = this.$pair, made: Details = new $Record<unknown>();
    if (key?.kind === "rsa") made.$set("modulusLength", bitsIn(key!.point)), made.$set("publicExponent", BigInt("0x" + key!.exponent.toString("hex")));
    if (key?.kind === "ec") made.$set("namedCurve", nameOfCurve(key!.curve));
    return key === null ? undefined : made;
  }

  $secret(): Buffer {
    if (this.$pair !== null) throw isWrongType(this.type, "secret");
    return this.$bytes;
  }

  equals(other: KeyObject): boolean {
    const a = this.$pair, b = other.$pair;
    if (this.type !== other.type || a?.kind !== b?.kind) return false;
    return a === null ? this.$bytes.length === other.$bytes.length && $timingSafeEqual(this.$bytes, other.$bytes) : derOf(a.publicHalf(), "").equals(derOf(b!.publicHalf(), ""));
  }

  private secretAs(format: string | undefined): unknown {
    check(format === undefined || format === "buffer" || format === "jwk");
    if (format !== "jwk") return Buffer.from(this.$bytes);
    const made: Jwk = new $Record<unknown>();
    made.$set("kty", "oct");
    made.$set("k", this.$bytes.toString("base64url"));
    return made;
  }

  export(options?): unknown {
    const key = this.$pair;
    if (key === null) return this.secretAs(option(options, "format"));
    if (options === undefined) $mustBe("options", "of type object", options);
    const { format, type } = option(options, "format") === "jwk" ? new Encoding("jwk", "") : encodingIn(options, key.kind, key.type === "public", "options.");
    return written(key, format, type);
  }

  $cloned(): KeyObject {
    return this.$pair === null ? new SecretKeyObject(null, Buffer.from(this.$bytes)) : objectFor(this.$pair);
  }

  get [Symbol.toStringTag](): string {
    return "KeyObject";
  }
}

class SecretKeyObject extends KeyObject {}

function objectFor(key: Key): KeyObject {
  return new KeyObject(key, Buffer.alloc(0));
}

function keyIn(given: KeyObject, isPrivate: boolean, creates: boolean): Key {
  check(!(creates && isPrivate));
  if (given.type !== "private" && (isPrivate || creates || given.type !== "public")) throw isWrongType(given.type, isPrivate || creates ? "private" : "private or public");
  return given.$pair!;
}

function wiped(bytes: Buffer, isPrivate: boolean, { format, type }: Encoding): Key {
  try {
    return read(bytes, isPrivate, format, type);
  } finally {
    bytes.fill(0);
  }
}

function known(given) {
  return $isDynamic(given) ? (given as KeyObject | string | $Uint8Array | ArrayBuffer | Jwk) : given;
}

function described(options, isPrivate: boolean, creates: boolean): Key {
  mustBeKnown(options);
  return $asMade(known(options.key), (data): Key => {
    if (data instanceof KeyObject) return keyIn(data, isPrivate, creates);
    if ($kindOf(data) === $Kind.Object || $kindOf(data) === $Kind.Record) return check(option(options, "format") === "jwk"), fromJwk(membersOf(data), isPrivate);
    return wiped(bytesOf(data, option(options, "encoding")), isPrivate, encodingIn(options, "", isPrivate ? false : undefined, "options."));
  });
}

function fromText(text: string, isPrivate: boolean): Key {
  if (!text.includes("-----BEGIN ")) throw hasNoStart();
  return wiped(Buffer.from(text), isPrivate, new Encoding("pem", ""));
}

function asymmetric<T>(given: T, isPrivate: boolean, creates: boolean = false): Key {
  return $asMade(known(given), (it): Key => {
    if ($kindOf(it) === $Kind.Record) return check(false), fromText("", isPrivate);
    if (typeof it === "string") return fromText(it, isPrivate);
    if (it instanceof KeyObject) return keyIn(it, isPrivate, creates);
    if ($kindOf(it) === $Kind.Object) return described(it, isPrivate, creates);
    return wiped(bytesOf(it, undefined), isPrivate, new Encoding("pem", ""));
  });
}

export function getCurves(): $Shared<string[]> {
  return ["prime256v1", "secp224r1", "secp384r1", "secp521r1"];
}

export function createSecretKey<T>(key: T, encoding?: string): KeyObject {
  return new SecretKeyObject(null, bytesOf(key, encoding));
}

export function createPublicKey<T>(key: T): KeyObject {
  return objectFor(asymmetric(key, false, true).publicHalf());
}

export function createPrivateKey<T>(key: T): KeyObject {
  return objectFor(asymmetric(key, true, true));
}

function whole(given: number, name: string, least: number, most: number): number {
  if (!Number.isInteger(given)) $isOutOfRange(name, "an integer", given);
  if (given < least || given > most) $isOutOfRange(name, ">= " + least + " && <= " + most, given);
  return given;
}

function isNoType(type: string): Error {
  return new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The argument 'type' must be a supported key type. Received " + $inspected(type));
}

export function generateKeySync(type: string, options): KeyObject {
  const length: number = options.length;
  if (type !== "hmac" && type !== "aes") throw isNoType(type);
  if (type === "hmac") whole(length, "options.length", 8, 2147483647);
  else if (![128, 192, 256].includes(length)) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The property 'options.length' must be one of: 128, 192, 256");
  const bytes = Buffer.alloc(length >> 3);
  fillRandomly(bytes.$items);
  return new SecretKeyObject(null, bytes);
}

export function generateKey(type: string, options, done): void {
  later(done, () => generateKeySync(type, options));
}

function makerFor(type: string, curve: string | undefined, length: number | undefined, exponent: number): () => Key {
  if (type === "ed25519" || type === "x25519") return () => generated(type, 0, Buffer.alloc(0));
  if (type === "ed448" || type === "x448") throw isUnsupported();
  check(!["rsa-pss", "dsa", "dh"].includes(type) && !type.startsWith("ml-"));
  if (type !== "rsa" && type !== "ec") throw isNoType(type);
  if (type === "ec") {
    const size = curveNamed(curve!);
    if (size === 0 && !["sec", "prime", "c2", "brainpool", "wap", "Oakley"].some(it => curve!.startsWith(it))) throw isBadCurve();
    check(size > 0 || curve === "secp256k1");
    return () => {
      if (size === 0) throw reported(15, 123, "UNKNOWN_GROUP");
      return generated(type, size, Buffer.alloc(0));
    };
  }
  const bytes = Buffer.alloc(4), size = whole(length!, "options.modulusLength", 0, 4294967295);
  bytes.writeUInt32BE(whole(exponent, "options.publicExponent", 0, 4294967295));
  if (exponent < 3 || exponent % 2 === 0) throw new $CodedRangeError("ERR_OUT_OF_RANGE", "publicExponent is invalid");
  return () => generated(type, size, bytes);
}

function writerFor(options, name, type: string, isPublic: boolean) {
  const wanted = option(options, name);
  if (wanted === undefined) return objectFor;
  const encoding = encodingIn(wanted, type, isPublic, "options." + name + ".");
  return (key: Key): unknown => written(key, encoding.format, encoding.type);
}

function pairWith(type: string, options) {
  mustBeKnown(options);
  if (option(options, "paramEncoding") !== undefined) $leaveClosed("This is there for programs without types");
  const show = writerFor(options, "publicKeyEncoding", type, true), keep = writerFor(options, "privateKeyEncoding", type, false);
  const make = makerFor(type, option(options, "namedCurve"), option(options, "modulusLength"), option(options, "publicExponent") ?? 65537);
  return () => {
    const key = make();
    return { publicKey: show(key.publicHalf()), privateKey: keep(key) };
  };
}

export function generateKeyPairSync(type: string, options?) {
  return pairWith(type, options)();
}

function pairLater(make, done): void {
  try {
    const { publicKey, privateKey } = make();
    $asTask(() => called(done, null, publicKey, privateKey));
  } catch (e) {
    $asTask(() => called(done, e, $vague(undefined), $vague(undefined)));
  }
}

export function generateKeyPair(type: string, options, done?): void {
  if (typeof options === "function") pairLater(pairWith(type, undefined), options);
  else pairLater(pairWith(type, options), done);
}

// ── signatures ──

function mannerOf<T>(given: T): Manner {
  if ($isDynamic(given)) return new Manner(Padding.Pkcs1, -2, false);
  return $asMade(given, (options): Manner => {
    const encoding: string | undefined = option(options, "dsaEncoding"), padding: number = option(options, "padding") ?? Padding.Pkcs1, salt: number = option(options, "saltLength") ?? -2;
    if (option(options, "context") !== undefined) $leaveClosed("This is there for programs without types");
    if (padding !== (padding | 0)) throw isInvalid("options.padding", padding);
    if (salt !== (salt | 0)) throw isInvalid("options.saltLength", salt);
    if (encoding !== undefined && encoding !== "der" && encoding !== "ieee-p1363") throw isInvalid("options.dsaEncoding", encoding);
    return new Manner(padding, salt, encoding === "ieee-p1363");
  });
}

function messageFor(key: Key, name: string | null | undefined, how: Digest, data: Buffer): Buffer {
  if (key.kind === "ed25519" && name != null) throw reported(6, 101, "COMMAND_NOT_SUPPORTED");
  return essenceOf(key, how, data.$items);
}

export function sign<D, K>(name: string | null | undefined, data: D, given: K, done?) {
  const bytes = bytesOf(data, undefined), manner = mannerOf(given), key = asymmetric(given, true), how = $digestForKeys(name ?? "sha256");
  const work = (): Buffer => signed(key, how, messageFor(key, name, how, bytes), manner);
  return done === undefined ? work() : later(done, work);
}

export function verify<D, K, S>(name: string | null | undefined, data: D, given: K, signature: S, done?) {
  const bytes = bytesOf(data, undefined), manner = mannerOf(given), claimed = bytesOf(signature, undefined), key = asymmetric(given, false), how = $digestForKeys(name ?? "sha256");
  const work = (): boolean => holds(key, how, messageFor(key, name, how, bytes), claimed, manner);
  return done === undefined ? work() : later(done, work);
}

abstract class Gathering extends $Gathering {
  protected readonly $how: Digest;
  private state: Hash | null;

  constructor(algorithm: string) {
    const how = $digestForKeys(algorithm), state = new Hash(how);
    super();
    this.$how = how;
    this.state = state;
  }

  update<T>(data: T, encoding: string = "utf8"): this {
    if (this.state === null) throw new $CodedError("ERR_CRYPTO_INVALID_STATE", "Not initialised");
    $withBytes(data, encoding, bytes => this.state!.update(bytes));
    return this;
  }

  $pass(bytes: Buffer): void {
    this.update(bytes);
  }

  protected $finish(key: Key): Buffer {
    if (key.kind === "ed25519") throw new $CodedError("ERR_CRYPTO_UNSUPPORTED_OPERATION", "Unsupported crypto operation");
    if (this.state === null) throw new $CodedError("ERR_CRYPTO_INVALID_STATE", "Not initialised");
    const digest = Buffer.$of(declassify(this.state.finish()).slice());
    this.state = null;
    return digest;
  }
}

export class Sign extends Gathering {
  sign<K>(given: K, encoding?) {
    const key = asymmetric(given, true), manner = mannerOf(given);
    return $encoded(signed(key, this.$how, this.$finish(key), manner).$items, encoding);
  }
}

export class Verify extends Gathering {
  verify<K, S>(given: K, signature: S, encoding?: string): boolean {
    const claimed = bytesOf(signature, encoding), key = asymmetric(given, false), manner = mannerOf(given);
    if (isCut(key, claimed, manner)) throw hasFailed("Malformed signature");
    const digest = this.$finish(key);
    return (key.kind !== "rsa" || manner.padding === Padding.Pkcs1 || (manner.padding === Padding.Pss && manner.salt >= -2)) && holds(key, this.$how, digest, claimed, manner);
  }
}

export function createSign(algorithm: string, options?): Sign {
  return new Sign(algorithm);
}

export function createVerify(algorithm: string, options?): Verify {
  return new Verify(algorithm);
}

// ── encryption with RSA ──

function digestIn(name: string | undefined, otherwise: Digest): Digest {
  const how = name === undefined ? otherwise : $digestNamed(name);
  if (how === null) throw new $CodedError("ERR_OSSL_EVP_INVALID_DIGEST", "Invalid digest used");
  return how;
}

function mustBeRsa(key: Key): Key {
  if (key.kind !== "rsa") throw reported(6, 125, "OPERATION_NOT_SUPPORTED_FOR_THIS_KEYTYPE");
  return key;
}

function coded<K, T>(given: K, buffer: T, isPrivate: boolean, encrypts: boolean): Buffer {
  if ($isDynamic(given)) return withRsa(mustBeRsa(asymmetric(given, isPrivate)), isPrivate, encrypts, isPrivate === encrypts ? Padding.Pkcs1 : Padding.Oaep, Digest.Sha1, Digest.Sha1, Buffer.alloc(0), bytesOf(buffer, undefined));
  return $asMade(given, (options): Buffer => {
    const hash: string | undefined = option(options, "oaepHash"), maskHash: string | undefined = option(options, "mgf1Hash"), encoding: string | undefined = option(options, "encoding"), signs = isPrivate === encrypts;
    const padding: number = option(options, "padding") || (signs ? Padding.Pkcs1 : Padding.Oaep), how = digestIn(hash, Digest.Sha1), mask = digestIn(maskHash, how);
    const label = bytesOf(option(options, "oaepLabel") ?? "", encoding), key = asymmetric(options, isPrivate), data = bytesOf(buffer, encoding);
    if (isPrivate && !encrypts && padding === Padding.Pkcs1) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "RSA_PKCS1_PADDING is no longer supported for private decryption");
    mustBeRsa(key);
    if (signs && (hash ?? maskHash) !== undefined) throw reported(6, 115, "INVALID_PADDING_MODE");
    if (signs && label.length > 0) throw reported(6, 114, "INVALID_OPERATION");
    if (padding !== Padding.Pkcs1 && padding !== Padding.None && (padding !== Padding.Oaep || signs)) throw reported(6, 109, "ILLEGAL_OR_UNSUPPORTED_PADDING_MODE");
    return withRsa(key, isPrivate, encrypts, padding, how, mask, label, data);
  });
}

export function publicEncrypt<K, T>(key: K, buffer: T): Buffer {
  return coded(key, buffer, false, true);
}

export function publicDecrypt<K, T>(key: K, buffer: T): Buffer {
  return coded(key, buffer, false, false);
}

export function privateEncrypt<K, T>(key: K, buffer: T): Buffer {
  return coded(key, buffer, true, true);
}

export function privateDecrypt<K, T>(key: K, buffer: T): Buffer {
  return coded(key, buffer, true, false);
}

// ── agreement ──

export function diffieHellman(options): Buffer {
  mustBeKnown(options);
  const isHeld = $fits<KeyObject>(options.privateKey) && $fits<KeyObject>(options.publicKey), theirs = asymmetric(options.publicKey, false), mine = asymmetric(options.privateKey, true);
  const fit = mine.kind === theirs.kind && ["ec", "x25519"].includes(mine.kind);
  if (!fit && isHeld) throw new $CodedError("ERR_CRYPTO_INCOMPATIBLE_KEY", "Incompatible key types for Diffie-Hellman: " + mine.kind + " and " + theirs.kind);
  const shared = fit && mine.curve === theirs.curve ? agreed(mine, theirs.point) : null;
  if (shared === null) throw hasFailed("diffieHellman operation failed");
  return shared;
}

function isOffCurve(): Error {
  return new $CodedError("ERR_CRYPTO_ECDH_INVALID_PUBLIC_KEY", "Public key is not valid for specified curve");
}

export class ECDH {
  readonly #curve: number;
  #key: Key | null = null;

  constructor(curve: string) {
    this.#curve = curveNamed(curve);
    check(this.#curve > 0 && !curve.startsWith("P-"));
  }

  private $hasMore(): void {}

  #held(): Key {
    check(this.#key !== null);
    return this.#key!;
  }

  getPublicKey(encoding?, format: string = "uncompressed") {
    const { point } = this.#held();
    check(format === "compressed" || format === "uncompressed");
    return $encoded((format === "compressed" ? Buffer.concat([Buffer.from([2 + (point.at(-1)! & 1)]), point.subarray(1, 1 + (point.length >> 1))]) : point).$items, encoding ?? undefined);
  }

  getPrivateKey(encoding?) {
    const all = declassify(this.#held().whole!.secret);
    return $encoded(all.subarray(Math.max(all.findIndex(it => it !== 0), 0)), encoding);
  }

  setPrivateKey<T>(key: T, encoding?: string): this {
    const given = bytesOf(key, encoding), size = (this.#curve + 7) >> 3;
    check(given.length <= size);
    const made = fromRaw(true, "ec", this.#curve, Buffer.concat([Buffer.alloc(size - given.length), given]));
    if (made === null) throw new $CodedRangeError("ERR_CRYPTO_INVALID_KEYTYPE", "Private key is not valid for specified curve");
    this.#key = made;
    return this;
  }

  generateKeys(encoding?, format?: string) {
    this.#key = generated("ec", this.#curve, Buffer.alloc(0));
    return this.getPublicKey(encoding, format);
  }

  computeSecret<T>(key: T, encoding?: string | null, output?) {
    const given = bytesOf(key, encoding ?? undefined);
    if (this.#key === null) throw new $CodedRangeError("ERR_CRYPTO_INVALID_KEYPAIR", "Invalid key pair");
    const shared = agreed(this.#key, given);
    if (shared === null) throw isOffCurve();
    return $encoded(shared.$items, output);
  }

  get [Symbol.toStringTag](): string {
    return "ECDH";
  }
}

export function createECDH(curve: string): ECDH {
  return new ECDH(curve);
}
