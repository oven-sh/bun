import type { Hidden } from "../../bun/crypto/bytes.ts";
import { Digest, Hash, Hmac, sizeOf } from "../../bun/crypto/hash.ts";
import { $textIn, Buffer } from "./bytes.ts";
import { $CodedError, $CodedRangeError, $CodedTypeError } from "./coded.ts";
import { $bytesFrom, $digestNamed, $withBytes } from "./digests.ts";
import { $Uint8Array } from "./typed.ts";
import { $someBytes } from "./webcrypto.ts";

const ALGORITHMS = "blake2b256 blake2b512 blake2s256 md4 md5 ripemd160 sha1 sha224 sha256 sha384 sha512 sha512-224 sha512-256 sha3-224 sha3-256 sha3-384 sha3-512 shake128 shake256";

function isInvalid(message: string): never {
  throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", message);
}

/** It traps on other names for the same. */
function digestCalled(name: string): Digest | null {
  const how = $digestNamed(name);
  check(how === null || ALGORITHMS.split(" ").includes(asciiLower(name) ?? ""));
  return how;
}

function isFree(how: Digest): boolean {
  return how === Digest.Shake128 || how === Digest.Shake256;
}

function lengthOf(how: Digest): int {
  return !isFree(how) ? sizeOf(how) : how === Digest.Shake128 ? 16 : 32;
}

class Running {
  constructor(readonly state: Hash | Hmac) {}
}

function resultOf({ state }: Running, how: Digest): Uint8Array {
  if (!(state instanceof Hash) || !isFree(how)) return declassify(state.finish()).slice();
  const out: Hidden = new Uint8Array(lengthOf(how));
  state.squeeze(out);
  return declassify(out).slice();
}

function given<E>(bytes: Uint8Array, to: E) {
  if (to === undefined || to === "buffer") return Buffer.$of(bytes.slice());
  if (typeof to === "string") return $textIn(bytes, to);
  $withBytes(to, "", room => (room.length < bytes.length ? isInvalid("TypedArray must be at least " + bytes.length + " bytes") : room.set(bytes)));
  return to;
}

function givenPlainly<E>(bytes: Uint8Array, to: E) {
  return to === undefined ? $Uint8Array.$of(bytes.slice()) : given(bytes, to);
}

function hashed<T>(how: Digest, data: T): Uint8Array {
  const it = new Running(new Hash(how));
  $withBytes(data, "utf8", bytes => it.state.update(bytes));
  return resultOf(it, how);
}

export class CryptoHasher {
  private running: Running | null;
  private readonly how: Digest;

  constructor(algorithm: string, key?) {
    if (algorithm === "") isInvalid("Invalid algorithm name");
    const how = digestCalled(algorithm), isKeyed = key !== undefined && key !== null;
    check(!isKeyed || (how !== null && !isFree(how) && how !== Digest.Blake2b256));
    this.how = how ?? isInvalid("Unsupported algorithm " + algorithm);
    this.running = new Running(key === undefined || key === null ? new Hash(this.how) : new Hmac(this.how, $bytesFrom(key)));
  }

  static get algorithms(): $Placed<string[]> {
    return ALGORITHMS.split(" ");
  }

  static hash<T>(algorithm: string, data: T, to?) {
    return given(hashed(digestCalled(algorithm) ?? isInvalid('Unsupported algorithm "' + algorithm + '"'), data), to);
  }

  $stated(): unknown[] {
    return [this.algorithm, this.byteLength];
  }

  private get live(): Running {
    if (this.running === null) throw new Error("HMAC has been consumed and is no longer usable");
    return this.running;
  }

  get algorithm(): string {
    return (this.live, ALGORITHMS.split(" ").find(name => $digestNamed(name) === this.how)!);
  }

  get byteLength(): number {
    return (this.live, lengthOf(this.how));
  }

  update<T>(data: T, encoding: string = "utf8"): this {
    const it = this.live;
    $withBytes(data, encoding, bytes => it.state.update(bytes));
    return this;
  }

  copy(): CryptoHasher {
    const made = new CryptoHasher(this.algorithm);
    made.running = new Running(this.live.state.copy());
    return made;
  }

  digest(to?) {
    const isKeyed = this.live.state instanceof Hmac, result = resultOf(this.live, this.how);
    this.running = isKeyed ? null : new Running(new Hash(this.how));
    return given(result, to);
  }
}

class Fixed {
  private running: Running | null;

  constructor(
    private readonly name: string,
    private readonly how: Digest,
  ) {
    this.running = new Running(new Hash(how));
  }

  private live(doing: string): Running {
    if (this.running === null) throw new $CodedError("ERR_INVALID_STATE", this.name + " hasher already digested, create a new instance to " + doing);
    return this.running;
  }

  get byteLength(): number {
    return sizeOf(this.how);
  }

  update<T>(data: T): this {
    const it = this.live("update");
    $withBytes(data, "utf8", bytes => it.state.update(bytes));
    return this;
  }

  digest(to?) {
    const result = resultOf(this.live("digest again"), this.how);
    this.running = null;
    return givenPlainly(result, to);
  }
}

export class MD4 extends Fixed {
  static readonly byteLength = 16;

  constructor() {
    super("MD4", $digestNamed("md4")!);
  }

  static hash<T>(data: T, to?) {
    return givenPlainly(hashed($digestNamed("md4")!, data), to);
  }
}

export class MD5 extends Fixed {
  static readonly byteLength = 16;

  constructor() {
    super("MD5", $digestNamed("md5")!);
  }

  static hash<T>(data: T, to?) {
    return givenPlainly(hashed($digestNamed("md5")!, data), to);
  }
}

export class SHA1 extends Fixed {
  static readonly byteLength = 20;

  constructor() {
    super("SHA1", $digestNamed("sha1")!);
  }

  static hash<T>(data: T, to?) {
    return givenPlainly(hashed($digestNamed("sha1")!, data), to);
  }
}

export class SHA224 extends Fixed {
  static readonly byteLength = 28;

  constructor() {
    super("SHA224", $digestNamed("sha224")!);
  }

  static hash<T>(data: T, to?) {
    return givenPlainly(hashed($digestNamed("sha224")!, data), to);
  }
}

export class SHA256 extends Fixed {
  static readonly byteLength = 32;

  constructor() {
    super("SHA256", $digestNamed("sha256")!);
  }

  static hash<T>(data: T, to?) {
    return givenPlainly(hashed($digestNamed("sha256")!, data), to);
  }
}

export class SHA384 extends Fixed {
  static readonly byteLength = 48;

  constructor() {
    super("SHA384", $digestNamed("sha384")!);
  }

  static hash<T>(data: T, to?) {
    return givenPlainly(hashed($digestNamed("sha384")!, data), to);
  }
}

export class SHA512 extends Fixed {
  static readonly byteLength = 64;

  constructor() {
    super("SHA512", $digestNamed("sha512")!);
  }

  static hash<T>(data: T, to?) {
    return givenPlainly(hashed($digestNamed("sha512")!, data), to);
  }
}

export class SHA512_256 extends Fixed {
  static readonly byteLength = 32;

  constructor() {
    super("SHA512_256", $digestNamed("sha512-256")!);
  }

  static hash<T>(data: T, to?) {
    return givenPlainly(hashed($digestNamed("sha512-256")!, data), to);
  }
}

export function sha<T>(data: T, to?) {
  return SHA512_256.hash(data, to);
}

function spelled<E>(bytes: Uint8Array, encoding: E) {
  if (encoding !== undefined && typeof encoding !== "number" && encoding !== "hex") return given(bytes, encoding);
  const hex = $textIn(bytes, "hex");
  return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
}

export function randomUUIDv5<T>(name: T, namespace: string, encoding?) {
  const known = ["dns", "url", "oid", "", "x500"].indexOf(asciiLower(namespace) || "?"), digits = known >= 0 ? "6ba7b81" + known + "9dad11d180b400c04fd430c8" : namespace.$$replaceAll("-", "");
  check(namespace.length === 36 || known >= 0);
  const it = new Running(new Hash(Digest.Sha1)), space = Buffer.from(digits, "hex");
  check(space.length === 16);
  it.state.update(space.$items);
  $withBytes(name, "utf8", bytes => it.state.update(bytes));
  const made = resultOf(it, Digest.Sha1).slice(0, 16);
  made[6] = (made[6] & 0x0f) | 0x50;
  made[8] = (made[8] & 0x3f) | 0x80;
  return spelled(made, encoding);
}

class Last {
  asked = -1;
  time = 0;
  count: int = 0;
}

const LATEST = 2 ** 48 - 1, byClock = new Last(), asAsked = new Last();

export function randomUUIDv7(encoding?, timestamp?) {
  const when = typeof encoding === "number" ? encoding : timestamp === undefined ? undefined : $numberOf(timestamp), made = $someBytes(16).slice();
  if (when !== undefined && !(when >= 0 && when <= LATEST)) throw new $CodedRangeError("ERR_OUT_OF_RANGE", 'The value of "timestamp" is out of range. It must be >= 0 and <= ' + $str(LATEST) + ". Received " + $str(when));
  if (when !== undefined && !Number.isInteger(when)) isInvalid('The "timestamp" property must be of type integer. Received number');
  const last = when === undefined ? byClock : asAsked, time = when ?? Date.now(), isNew = when === undefined ? time > last.time : time !== last.asked;
  if (isNew) last.asked = last.time = time;
  else if (++last.count > 0xfff) last.time = Math.min(last.time + 1, LATEST);
  if (isNew || last.count > 0xfff) last.count = ((made[6] & 7) << 8) | made[7];
  for (let i = 0; i < 6; i++) made[i] = Math.floor(last.time / 256 ** (5 - i)) % 256;
  made[6] = 0x70 | (last.count >> 8);
  made[7] = last.count & 255;
  made[8] = (made[8] & 0x3f) | 0x80;
  return spelled(made, encoding);
}
