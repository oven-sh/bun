import { declassify } from "dough";
import { Authenticated, Cipher, InBlocks, InStream, Mode } from "../../bun/crypto/cipher.ts";
import { $textAsked } from "./asked.ts";
import { $bytesOf, $joinedBytes, Buffer } from "./bytes.ts";
import { $CodedError, $CodedRangeError, $CodedTypeError, $mustBe } from "./coded.ts";
import { $bytesFrom, $OF_BYTES, $OF_KEYS } from "./digests.ts";
import { StringDecoder } from "./node-string_decoder.ts";
import { $Digesting } from "./digesting.ts";

class OpenSslError extends Error {
  opensslErrorStack: string[] = [];
  library = "Cipher functions";
  function = "OPENSSL_internal";
  reason: string;
  code: string;

  constructor(number: string, reason: string) {
    super("error:1e0000" + number + ":Cipher functions:OPENSSL_internal:" + reason);
    this.reason = reason;
    this.code = "ERR_OSSL_" + reason;
  }

  $isNameless(): void {}
}

function isNotTheTime(what: string): never {
  throw new $CodedError("ERR_CRYPTO_INVALID_STATE", "Invalid state" + (what === "" ? "" : " for operation " + what));
}

function mustFitTag(length: number): void {
  if (length !== 4 && length !== 8 && !(length >= 12 && length <= 16)) throw new $CodedTypeError("ERR_CRYPTO_INVALID_AUTH_TAG", "Invalid authentication tag length: " + Math.abs(length));
}

function mustFit(isIv: boolean, isKey: boolean): void {
  if (!isIv) throw new $CodedTypeError("ERR_CRYPTO_INVALID_IV", "Invalid initialization vector");
  if (!isKey) throw new $CodedRangeError("ERR_CRYPTO_INVALID_KEYLEN", "Invalid key length");
}

function cipherFor(name: string, key: Uint8Array, iv: Uint8Array | null, decrypts: boolean): Cipher {
  const whole = name.length === 6 ? "aes-" + name.slice(3) + "-cbc" : name, bits = whole.slice(4, 7), mode = whole.slice(8), size = iv?.length ?? 0;
  check(!["bf", "rc", "id"].includes(name.slice(0, 2)));
  if (["des-cbc", "des-ecb", "des-ede", "des-ede-cbc", "des-ede3", "des-ede3-cbc", "des-ede3-ecb", "des3", "3des"].includes(name)) {
    mustFit(size === (name.endsWith("cbc") || name.length === 4 ? 8 : 0), key.length === (name.includes("3") ? 24 : name.includes("ede") ? 16 : 8));
    return new InBlocks(false, key, iv ?? new Uint8Array(0), decrypts, null);
  }
  const isKnown = whole.length === 11 && whole.startsWith("aes-") && ["128", "192", "256"].includes(bits) && ["cbc", "cfb", "ctr", "ecb", "gcm", "ofb"].includes(mode);
  if (!isKnown || whole === "aes-192-cfb") throw new $CodedError("ERR_CRYPTO_UNKNOWN_CIPHER", "Unknown cipher");
  mustFit(mode === "ecb" ? size === 0 : mode === "gcm" ? size > 0 && size <= 128 : size === 16, key.length * 8 === Number(bits));
  if (mode === "gcm") return new Authenticated(key, iv!, decrypts);
  if (mode === "ecb" || mode === "cbc") return new InBlocks(true, key, iv ?? new Uint8Array(0), decrypts, null);
  return new InStream(mode === "ctr" ? Mode.Ctr : mode === "ofb" ? Mode.Ofb : Mode.Cfb, key, iv!, decrypts);
}

abstract class Coding extends $Digesting {
  private readonly $cipher: Cipher;
  private $extra: Uint8Array | null = new Uint8Array(0);
  private $decoder: StringDecoder | null = null;
  protected $tag: Uint8Array | null = null;
  protected $tagLength: number = 0;
  protected $isOver = false;

  constructor(name: string, key, iv, options, private readonly $decrypts: boolean) {
    const cipher = cipherFor(name.toLowerCase(), $bytesFrom(key, "key", $OF_KEYS), iv == null ? null : $bytesFrom(iv, "iv", $OF_BYTES), $decrypts);
    super();
    this.$cipher = cipher;
    if (options == null || !("authTagLength" in options) || options.authTagLength === undefined || !this.$hasTag) return;
    mustFitTag(options.authTagLength);
    this.$tagLength = options.authTagLength;
  }

  protected get $hasTag(): boolean {
    return this.$cipher instanceof Authenticated;
  }

  private $begin(): void {
    if (this.$extra !== null && this.$cipher instanceof Authenticated) this.$cipher.gcm.authenticate(this.$extra);
    this.$extra = null;
  }

  private $spelled(bytes: Buffer, encoding: string, isLast: boolean): string {
    this.$decoder ??= new StringDecoder(encoding);
    check(this.$decoder.encoding === new StringDecoder(encoding).encoding);
    return isLast ? this.$decoder.end(bytes) : this.$decoder.write(bytes);
  }

  private $handedOut(bytes: Buffer, encoding, isLast: boolean) {
    if (encoding == null || encoding === "buffer") return bytes;
    return this.$spelled(bytes, encoding, isLast);
  }

  private $take(input: Uint8Array): Buffer {
    if (this.$isOver) throw new Error("Trying to add data in unsupported state");
    this.$begin();
    const out = new Uint8Array(input.length + 16);
    return Buffer.$of(out.slice(0, this.$cipher.update(input, out)));
  }

  update(data, from?, to?) {
    if (typeof data === "number" || data == null) $mustBe("data", "of type string or an instance of Buffer, TypedArray, or DataView", data);
    if (typeof data === "string") check(from !== "hex" || data.length % 2 === 0);
    return this.$handedOut(this.$take(typeof data === "string" ? $bytesOf(data, from ?? "utf8") : $bytesFrom(data)), to, false);
  }

  private $finish(): Buffer {
    if (this.$isOver) isNotTheTime("");
    this.$begin();
    this.$isOver = true;
    const cipher = this.$cipher, out = new Uint8Array(16);
    if (cipher instanceof Authenticated) {
      const tag = declassify(cipher.gcm.finish()), wanted = this.$tag;
      let differs = wanted === null ? 1 : 0;
      for (let i = 0; i < (wanted?.length ?? 0); i++) differs |= tag[i] ^ wanted![i];
      if (this.$decrypts && differs !== 0) throw new Error("Unsupported state or unable to authenticate data");
      if (!this.$decrypts) this.$tag = tag.slice(0, this.$tagLength === 0 ? 16 : this.$tagLength | 0);
    }
    if (!(cipher instanceof InBlocks) || (!cipher.pads && cipher.count === 0)) return Buffer.alloc(0);
    if (!cipher.pads) throw new OpenSslError("6a", "DATA_NOT_MULTIPLE_OF_BLOCK_LENGTH");
    if (this.$decrypts && cipher.count !== cipher.size) throw new OpenSslError("7b", "WRONG_FINAL_BLOCK_LENGTH");
    const size = cipher.finish(out);
    if (size < 0) throw new OpenSslError("65", "BAD_DECRYPT");
    return Buffer.$of(out.slice(0, size));
  }

  $pass(bytes: Buffer): Buffer | undefined {
    return this.$take(bytes.$items.slice());
  }

  $rest(): Buffer | undefined {
    return this.$finish();
  }

  final(to?) {
    return this.$handedOut(this.$finish(), to, true);
  }

  protected $authenticate(extra: Uint8Array): void {
    if (this.$extra === null || !this.$hasTag) isNotTheTime("setAAD");
    this.$extra = $joinedBytes(this.$extra, extra);
  }

  protected $pad(pads: boolean): void {
    if (this.$isOver) isNotTheTime("setAutoPadding");
    if (this.$cipher instanceof InBlocks) check(this.$extra !== null), (this.$cipher.pads = pads);
  }
}

export class Cipheriv2 extends Coding {
  constructor(name: string, key, iv, options?) {
    super(name, key, iv, options, false);
  }

  setAAD(extra, options?): this {
    this.$authenticate($bytesFrom(extra, "aadbuf", $OF_BYTES));
    return this;
  }

  setAutoPadding(pads: boolean = true): this {
    this.$pad(pads);
    return this;
  }

  getAuthTag(): Buffer {
    if (this.$tag === null) isNotTheTime("getAuthTag");
    return Buffer.$of(this.$tag.slice());
  }
}

export class Decipheriv2 extends Coding {
  constructor(name: string, key, iv, options?) {
    super(name, key, iv, options, true);
  }

  setAAD(extra, options?): this {
    this.$authenticate($bytesFrom(extra, "aadbuf", $OF_BYTES));
    return this;
  }

  setAutoPadding(pads: boolean = true): this {
    this.$pad(pads);
    return this;
  }

  setAuthTag(tag, encoding?): this {
    const bytes = typeof tag === "string" ? $bytesOf(tag, encoding ?? "utf8") : $bytesFrom(tag, "buffer", $OF_BYTES);
    if (this.$tag !== null || this.$isOver || !this.$hasTag) isNotTheTime("setAuthTag");
    mustFitTag(this.$tagLength === 0 || this.$tagLength === bytes.length ? bytes.length : -bytes.length);
    this.$tag = bytes.slice();
    return this;
  }
}

export function createCipheriv($cipher: string, key, iv, options?): Cipheriv2 {
  return new Cipheriv2($cipher, key, iv, options);
}

export function createDecipheriv($cipher: string, key, iv, options?): Decipheriv2 {
  return new Decipheriv2($cipher, key, iv, options);
}
