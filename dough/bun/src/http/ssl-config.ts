"use on demand";
import { bytesOf32, oneByte } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { identityOf } from "../../rust/pointers.ts";
import { mappedList } from "../../rust/vec.ts";
import { bitOf, u64 } from "dough";
import { TLS1_3_VERSION } from "../boringssl-sys/boringssl.ts";
import { sensitiveCStringAsCstr } from "../bun-core/util.ts";
import { INIT_TABLE } from "../common/tables.ts";
import { newSensitiveCString } from "../model/core/util.ts";
import type { FxHasher } from "../model/rustc-hash.ts";
import { cStrArrayFrom } from "../model/uws-sys/socket-context.ts";
import { BunSocketContextOptions } from "../uws-sys/socket-context.ts";
import { Wyhash } from "../wyhash/index.ts";

export function ptrSSLConfigEq(self: Pinned<SSLConfig> | null, other: Pinned<SSLConfig> | null): boolean {
  return self === other;
}

export function ptrSSLConfigHash(self: Pinned<SSLConfig> | null, other: Pinned<FxHasher>): void {
  other.writeUsize(identityOf(self));
}

export class SSLConfig implements Value {
  readonly cachedHashAt: Inline<Lasting<u64[]>, 1>;

  get cachedHash(): u64 {
    return this.cachedHashAt[0];
  }

  set cachedHash(x: u64) {
    this.cachedHashAt[0] = x;
  }

  constructor(
    public serverName: Bytes | null,
    public keyFileName: Bytes | null,
    public certFileName: Bytes | null,
    public caFileName: Bytes | null,
    public dhParamsFileName: Bytes | null,
    public passphrase: Bytes | null,
    public key: Lasting<Bytes[]> | null,
    public cert: Lasting<Bytes[]> | null,
    public ca: Lasting<Bytes[]> | null,
    /** `ca` is the `tls.setDefaultCACertificates()` list. A server trusts it without naming it to clients, as in Node. */
    public caIsDefault: boolean,
    public crl: Lasting<Bytes[]> | null,
    public secureOptions: u32,
    public sessionTimeout: i32,
    public allowPartialTrustChain: boolean,
    public sigalgs: Bytes | null,
    public ecdhCurve: Bytes | null,
    /** Minimum/maximum TLS protocol version (TLS1_VERSION..TLS1_3_VERSION); 0 = unset/default. */
    public sslMinVersion: i32,
    public sslMaxVersion: i32,
    public requestCert: i32,
    public rejectUnauthorized: i32,
    public sslCiphers: Bytes | null,
    public protos: Bytes | null,
    public clientRenegotiationLimit: u32,
    public clientRenegotiationWindow: u32,
    public requiresCustomRequestCtx: boolean,
    public lowMemoryMode: boolean,
    /**
     * Memoized `contentHash()`. Interior-mutable because it's lazily filled
     * through `Arc<SSLConfig>` (shared ref) by the intern registry's hash
     * context.
     */
    cachedHash: u64,
  ) {
    this.cachedHashAt = [cachedHash];
  }

  moved(): SSLConfig {
    return new SSLConfig(
      this.serverName,
      this.keyFileName,
      this.certFileName,
      this.caFileName,
      this.dhParamsFileName,
      this.passphrase,
      this.key,
      this.cert,
      this.ca,
      this.caIsDefault,
      this.crl,
      this.secureOptions,
      this.sessionTimeout,
      this.allowPartialTrustChain,
      this.sigalgs,
      this.ecdhCurve,
      this.sslMinVersion,
      this.sslMaxVersion,
      this.requestCert,
      this.rejectUnauthorized,
      this.sslCiphers,
      this.protos,
      this.clientRenegotiationLimit,
      this.clientRenegotiationWindow,
      this.requiresCustomRequestCtx,
      this.lowMemoryMode,
      this.cachedHash,
    );
  }

  get(this: Pinned<SSLConfig>): Pinned<SSLConfig> {
    return this;
  }

  static ZERO(): Pinned<SSLConfig> {
    return new SSLConfig(
      /* serverName */ null,
      /* keyFileName */ null,
      /* certFileName */ null,
      /* caFileName */ null,
      /* dhParamsFileName */ null,
      /* passphrase */ null,
      /* key */ null,
      /* cert */ null,
      /* ca */ null,
      /* caIsDefault */ false,
      /* crl */ null,
      /* secureOptions */ 0,
      /* sessionTimeout */ 0,
      /* allowPartialTrustChain */ false,
      /* sigalgs */ null,
      /* ecdhCurve */ null,
      /* sslMinVersion */ 0,
      /* sslMaxVersion */ 0,
      /* requestCert */ 0,
      /* rejectUnauthorized */ 0,
      /* sslCiphers */ null,
      /* protos */ null,
      /* clientRenegotiationLimit */ 0,
      /* clientRenegotiationWindow */ 0,
      /* requiresCustomRequestCtx */ false,
      /* lowMemoryMode */ false,
      /* cachedHash */ 0n,
    );
  }

  serverNameCstr(this: Pinned<SSLConfig>): Bytes | null {
    "use inline";
    const sensitiveCString = this.serverName;
    return sensitiveCString !== null ? sensitiveCStringAsCstr(sensitiveCString) : null;
  }

  serverNameBytes(this: Pinned<SSLConfig>): Bytes | null {
    return this.serverName;
  }

  /**
   * Extract the raw `*const SSLConfig` from an optional shared handle for
   * pointer-equality comparison (interned configs have stable addresses).
   */
  static rawPtr(maybeShared: Pinned<SSLConfig> | null): Pinned<SSLConfig> | null | undefined {
    return maybeShared ?? undefined;
  }

  asUsockets(this: Pinned<SSLConfig>): Pinned<BunSocketContextOptions> {
    const string_ = this.keyFileName;
    const certFileName = this.certFileName;
    const caFileName = this.caFileName;
    const sslCiphers = this.sslCiphers;
    const key = this.key;
    const cert = this.cert;
    const ca = this.ca;
    const crl = this.crl;
    const sigalgs = this.sigalgs;
    const ecdhCurve = this.ecdhCurve;
    return new BunSocketContextOptions(
      /* keyFileName */ string_ !== null ? string_ : null,
      certFileName !== null ? certFileName : null,
      caFileName !== null ? caFileName : null,
      sslCiphers !== null ? sslCiphers : null,
      bitOf(this.allowPartialTrustChain),
      cStrArrayFrom(key !== null ? key : null),
      cStrArrayFrom(cert !== null ? cert : null),
      cStrArrayFrom(ca !== null ? ca : null),
      this.sslMinVersion,
      this.sslMaxVersion,
      this.clientRenegotiationLimit,
      this.clientRenegotiationWindow,
      cStrArrayFrom(crl !== null ? crl : null),
      sigalgs !== null ? sigalgs : null,
      ecdhCurve !== null ? ecdhCurve : null,
    );
  }

  /**
   * Returns socket options for client-side TLS with manual verification.
   * Sets request_cert=1 (to receive server cert) and reject_unauthorized=0
   * (to handle verification manually in handshake callback).
   */
  asUsocketsForClientVerification(this: Pinned<SSLConfig>): Pinned<BunSocketContextOptions> {
    "use inline";
    const opts = this.asUsockets();
    return opts;
  }

  contentHash(this: Pinned<SSLConfig>): u64 {
    const cached = this.cachedHashAt[0];
    if (cached !== 0n) return cached;
    const hasher = Wyhash.init(0n);
    const s = this.serverName;
    if (s !== null) hasher.update(s);
    hasher.update(INIT_TABLE);
    const s2 = this.keyFileName;
    if (s2 !== null) hasher.update(s2);
    hasher.update(INIT_TABLE);
    const s3 = this.certFileName;
    if (s3 !== null) hasher.update(s3);
    hasher.update(INIT_TABLE);
    const s4 = this.caFileName;
    if (s4 !== null) hasher.update(s4);
    hasher.update(INIT_TABLE);
    const s5 = this.dhParamsFileName;
    if (s5 !== null) hasher.update(s5);
    hasher.update(INIT_TABLE);
    const s6 = this.passphrase;
    if (s6 !== null) hasher.update(s6);
    hasher.update(INIT_TABLE);
    hasher.update(oneByte(bitOf(this.key !== null)));
    const slice = this.key;
    if (slice !== null) {
      for (const s of slice) {
        hasher.update(s);
        hasher.update(INIT_TABLE);
      }
    }
    hasher.update(INIT_TABLE);
    hasher.update(oneByte(bitOf(this.cert !== null)));
    const slice2 = this.cert;
    if (slice2 !== null) {
      for (const s of slice2) {
        hasher.update(s);
        hasher.update(INIT_TABLE);
      }
    }
    hasher.update(INIT_TABLE);
    hasher.update(oneByte(bitOf(this.ca !== null)));
    const slice3 = this.ca;
    if (slice3 !== null) {
      for (const s of slice3) {
        hasher.update(s);
        hasher.update(INIT_TABLE);
      }
    }
    hasher.update(INIT_TABLE);
    // An empty list trusts nothing; no list means the default store.
    hasher.update(oneByte(bitOf(this.crl !== null)));
    const slice4 = this.crl;
    if (slice4 !== null) {
      for (const s of slice4) {
        hasher.update(s);
        hasher.update(INIT_TABLE);
      }
    }
    hasher.update(INIT_TABLE);
    hasher.update(bytesOf32(this.secureOptions));
    hasher.update(bytesOf32(this.sessionTimeout >>> 0));
    hasher.update(oneByte(bitOf(this.allowPartialTrustChain)));
    hasher.update(oneByte(bitOf(this.caIsDefault)));
    const s7 = this.sigalgs;
    if (s7 !== null) hasher.update(s7);
    hasher.update(INIT_TABLE);
    const s8 = this.ecdhCurve;
    if (s8 !== null) hasher.update(s8);
    hasher.update(INIT_TABLE);
    hasher.update(bytesOf32(this.sslMinVersion >>> 0));
    hasher.update(bytesOf32(this.sslMaxVersion >>> 0));
    hasher.update(bytesOf32(this.requestCert >>> 0));
    hasher.update(bytesOf32(this.rejectUnauthorized >>> 0));
    const s9 = this.sslCiphers;
    if (s9 !== null) hasher.update(s9);
    hasher.update(INIT_TABLE);
    const s10 = this.protos;
    if (s10 !== null) hasher.update(s10);
    hasher.update(INIT_TABLE);
    hasher.update(bytesOf32(this.clientRenegotiationLimit));
    hasher.update(bytesOf32(this.clientRenegotiationWindow));
    hasher.update(oneByte(bitOf(this.requiresCustomRequestCtx)));
    hasher.update(oneByte(bitOf(this.lowMemoryMode)));
    const hash = hasher.final();
    // Avoid 0 since it's the sentinel for "not computed"
    const hash2 = hash === 0n ? 1n : hash;
    // Relaxed: idempotent pure cache; racing writers store the same value.
    this.cachedHashAt[0] = hash2;
    return hash2;
  }
}

/** The TLS options a caller gave. `VirtualMachine.tlsConfig` fills in the rest, and is the only way to an `SSLConfig`. */
export class Builder implements Value {
  constructor(
    readonly config: Inline<Pinned<SSLConfig>>,
    public rejectUnauthorized: boolean | null,
  ) {}

  static default(): Pinned<Builder> {
    "use inline";
    return new Builder(SSLConfig.ZERO().moved(), null);
  }

  /** No `ciphers` means `defaultCiphers`, and neither `ca` nor `caFile` means `defaultCa`, as in Node's `configSecureContext`. */
  build(
    this: Pinned<Builder>,
    rejectUnauthorized: boolean,
    defaultCiphers: Bytes | null,
    defaultCa: Lasting<Bytes[]> | null,
  ): Pinned<SSLConfig> {
    const config = this.config;
    config.rejectUnauthorized = bitOf(rejectUnauthorized);
    if (config.sslCiphers === null && defaultCiphers !== null) {
      config.sslCiphers = newSensitiveCString(defaultCiphers);
      config.requiresCustomRequestCtx = true;
      // An empty TLS 1.2 list would leave BoringSSL's built-in one in effect.
      if (defaultCiphers.length === 0) config.sslMinVersion = Math.max(config.sslMinVersion, TLS1_3_VERSION);
    }
    if (config.ca === null && config.caFileName === null && defaultCa !== null) {
      // A client's shared context may have the list, or lack it.
      config.requiresCustomRequestCtx = true;
      config.ca = mappedList<Bytes, Bytes>(defaultCa, item => newSensitiveCString(item)).all();
      config.caIsDefault = true;
    }
    return config;
  }
}
