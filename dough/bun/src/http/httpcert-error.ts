"use on demand";
import type { UsBunVerifyErrorT } from "../uws-sys/index.ts";

export class HTTPCertError implements Value {
  constructor(readonly errorNo: i32) {}

  /** Build from the uSockets verify-error struct delivered to `onHandshake`. */
  static fromVerifyError(sslError: UsBunVerifyErrorT): HTTPCertError {
    return new HTTPCertError(sslError.errorNo);
  }
}
