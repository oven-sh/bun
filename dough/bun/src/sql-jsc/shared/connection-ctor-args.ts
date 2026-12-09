"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref, caught } from "../../../rust/core.ts";
import { numberClamp, u32OfFloat } from "../../../rust/formatting.ts";
import { at5 } from "../../../rust/lists.ts";
import { Secrets } from "../../../rust/sockets.ts";
import { ThrownJsError } from "../../bun-core/global.ts";
import { containsChar } from "../../bun-core/string/immutable.ts";
import type { SSLConfig } from "../../http/ssl-config.ts";
import { jsGlobalObjectThrowInvalidArguments, jsGlobalObjectThrowValue } from "../../jsc/jsglobal-object.ts";
import { jsValueIsObject } from "../../jsc/jsvalue.ts";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";
import { virtualMachineSslCtxCacheGetOrCreate } from "../../model/jsc/virtual-machine.ts";
import { createBunSocketErrorToJs, sslConfigAsUsocketsForClientVerification, sslConfigFromJs } from "../jsc.ts";
import { SSLMode } from "../../sql/shared/sslmode.ts";
import { CreateBunSocketErrorT } from "../../uws-sys/index.ts";

const SSL_MODES: [SSLMode, SSLMode, SSLMode, SSLMode, SSLMode] = [
  SSLMode.Disable,
  SSLMode.Prefer,
  SSLMode.Require,
  SSLMode.VerifyCa,
  SSLMode.VerifyFull,
];

export class ConnectionCtorArgs implements Value {
  constructor(
    readonly sslMode: SSLMode,
    readonly tlsConfig: Pinned<SSLConfig> | null,
    /** Moves into the connection. */
    readonly secure: Secrets | null,
    /** Zero disables the timer. */
    readonly idleTimeoutMs: u32,
    readonly connectionTimeoutMs: u32,
    readonly maxLifetimeMs: u32,
  ) {}

  /** `sslMode` is an index of `SSL_MODES`. `Ok(None)`: a JS exception is pending. */
  static parse(
    hostname: Bytes,
    sslMode: u8,
    tlsObject: JSValue,
    idleTimeout: number,
    connectionTimeout: number,
    maxLifetime: number,
  ): ConnectionCtorArgs | null {
    // A C string from here on: the resolver, SNI and the certificate check would see the name up to the NUL.
    if (containsChar(hostname, 0)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("hostname must not contain null bytes"));
    const sslMode2 = at5(SSL_MODES, sslMode);
    let tlsConfig: Pinned<SSLConfig> | null = null;
    let secure: Secrets | null = null;
    if (sslMode2 !== SSLMode.Disable) {
      // `true` arrives as an object that names the server.
      if (!jsValueIsObject(tlsObject)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("tls must be a boolean or an object"));
      const config = caught(() => sslConfigFromJs(tlsObject), ThrownJsError);
      if (!(config instanceof ThrownJsError)) tlsConfig = config;
      else return null;
      // We always request the cert so we can verify it and manually
      // abort if the hostname doesn't match. Built here (not at STARTTLS
      // time) so cert/CA errors throw synchronously; the per-VM weak
      // `SSLContextCache` shares one `SSL_CTX*` per distinct config
      // across pooled connections and reconnects.
      let err = CreateBunSocketErrorT.none;
      const opts = sslConfigAsUsocketsForClientVerification(tlsConfig);
      if (opts !== null) {
        const ref = new Ref<CreateBunSocketErrorT>(err);
        const ctxCacheGetOrCreate = virtualMachineSslCtxCacheGetOrCreate(bunVm(), opts, ref);
        err = ref.value;
        secure = ctxCacheGetOrCreate;
      } else {
        secure = null;
      }
      if (secure === null) throw new ThrownJsError(jsGlobalObjectThrowValue(createBunSocketErrorToJs(err)));
    }
    return new ConnectionCtorArgs(
      sslMode2,
      tlsConfig,
      secure,
      timeoutMs(idleTimeout),
      timeoutMs(connectionTimeout),
      timeoutMs(maxLifetime),
    );
  }
}

function timeoutMs(value: number): u32 {
  "use inline";
  // `as` maps NaN to zero.
  return u32OfFloat(numberClamp(+value, +0, +(0x7fffffff as number)));
}
