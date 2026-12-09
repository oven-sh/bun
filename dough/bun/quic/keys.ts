"use dough";
"use on demand";
// RFC 9001, sections 5 and 6, and RFC 9369
import { load32, load64, store64, swap64, u64 } from "dough";
import { Aes } from "../crypto/aes.ts";
import { concat, fromHex } from "../crypto/bytes.ts";
import type { Hidden, In } from "../crypto/bytes.ts";
import { ChaChaPoly, chacha20 } from "../crypto/chacha.ts";
import { Gcm } from "../crypto/gcm.ts";
import { Digest, hkdfExtract, sizeOf } from "../crypto/hash.ts";
import { expandLabel } from "../crypto/tls-keys.ts";
import { Suite, suiteOf } from "../crypto/tls-suites.ts";

export const enum Kind {
  Initial,
  Early,
  Handshake,
  Retry,
  Short,
}

export class Version {
  constructor(
    readonly number: u32,
    readonly label: string,
    /** What is added to the kind of a packet */
    readonly shift: u8,
    readonly salt: string,
    readonly retryKey: string,
    readonly retryNonce: string,
  ) {}

  /** Of a Retry packet without it */
  retryTag(originalId: Uint8Array, packet: Uint8Array): Uint8Array {
    const tag = new Uint8Array(16);
    const all = concat(new Uint8Array([originalId.length]), originalId, packet);
    new Gcm(fromHex(this.retryKey)).seal(fromHex(this.retryNonce), all, EMPTY, tag);
    return tag;
  }

  initialKeys(id: Uint8Array, isOfClient: boolean): Keys {
    const secret = hkdfExtract(Digest.Sha256, fromHex(this.salt), id);
    const own = expandLabel(Digest.Sha256, secret, isOfClient ? "client in" : "server in", EMPTY, 32);
    return Keys.from(this, suiteOf(0x1301)!, own);
  }
}

const EMPTY = new Uint8Array(0);
export const VERSIONS = [
  new Version(1, "quic", 0, "38762cf7f55934b34d179ae6a4c80cadccbb7f0a", "be0c690b9f66575a1d766b54e368c84e", "461599d35d632bf2239825bb"),
  new Version(0x6b3343cf, "quicv2", 1, "0dede3def700a6db819381be6e269dcbf9bd2ed9", "8fb4b01b56ac48e260fbcbcead7ccc92", "d86969bc2d7c6d9990efb04a"),
];

/** What hides the number of a packet. It outlasts the other keys. */
class Veil {
  private readonly aes: Aes | null;
  private readonly key: Hidden;
  private readonly zeros = new Uint8Array(5);
  readonly mask = new Uint8Array(16);

  constructor(suite: Suite, key: In) {
    this.aes = suite.isChaCha ? null : new Aes(key, false);
    this.key = key.slice();
  }

  sample(bytes: Uint8Array): void {
    if (this.aes !== null) this.aes.encrypt(EMPTY, bytes, this.mask);
    else chacha20(this.key, load32(bytes, 0), bytes.subarray(4, 16), this.zeros, this.mask);
  }
}

export class Keys {
  private readonly cipher: Gcm | ChaChaPoly;
  private readonly iv: Hidden;
  private readonly nonce: Hidden;
  private readonly secret: Hidden;
  used: int = 0;

  private constructor(
    private readonly version: Version,
    private readonly suite: Suite,
    secret: In,
    private readonly veil: Veil,
  ) {
    const key = expandLabel(suite.digest, secret, version.label + " key", EMPTY, suite.keySize);
    this.cipher = suite.isChaCha ? new ChaChaPoly(key) : new Gcm(key);
    this.iv = expandLabel(suite.digest, secret, version.label + " iv", EMPTY, 12);
    this.nonce = this.iv.slice();
    this.secret = secret.slice();
  }

  static from(version: Version, suite: Suite, secret: In): Keys {
    return new Keys(version, suite, secret, new Veil(suite, expandLabel(suite.digest, secret, version.label + " hp", EMPTY, suite.keySize)));
  }

  next(): Keys {
    const { digest } = this.suite;
    return new Keys(this.version, this.suite, expandLabel(digest, this.secret, this.version.label + " ku", EMPTY, sizeOf(digest)), this.veil);
  }

  private count(number: int): void {
    store64(this.nonce, 4, load64(this.iv, 4) ^ swap64(u64(number)));
  }

  /** The number is at `at`, and the last 16 bytes of `packet` are room for the tag. */
  seal(packet: Uint8Array, at: int, number: int, showsLoss: boolean): void {
    const size = (packet[0] & 3) + 1;
    const body = packet.subarray(at + size);
    this.count(number);
    this.cipher.seal(this.nonce, packet.subarray(0, at + size), body.subarray(0, body.length - 16), body);
    this.used++;
    this.veil.sample(packet.subarray(at + 4, at + 20));
    packet[0] ^= this.veil.mask[0] & (packet[0] > 127 ? 15 : showsLoss ? 7 : 31);
    for (let i = 0; i < size; i++) packet[at + i] ^= this.veil.mask[1 + i];
  }

  /** The number of the packet, which has at least 20 bytes from `at` on */
  unveil(packet: Uint8Array, at: int, largest: int, showsLoss: boolean): int {
    this.veil.sample(packet.subarray(at + 4, at + 20));
    packet[0] ^= this.veil.mask[0] & (packet[0] > 127 ? 15 : showsLoss ? 7 : 31);
    const size = (packet[0] & 3) + 1;
    let low = 0;
    for (let i = 0; i < size; i++) low = low * 256 + (packet[at + i] ^= this.veil.mask[1 + i]);
    const window = size === 4 ? 4294967296 : 1 << (8 * size);
    const expected = largest + 1;
    const candidate = expected - (0 + (expected % window)) + low;
    if (2 * (expected - candidate) >= window) return candidate + window;
    return 2 * (candidate - expected) > window && candidate >= window ? candidate - window : candidate;
  }

  /** In place. `from` is where the header ends. */
  open(packet: Uint8Array, from: int, number: int): boolean {
    this.count(number);
    return this.cipher.open(this.nonce, packet.subarray(0, from), packet.subarray(from), packet.subarray(from));
  }
}
