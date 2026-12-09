"use on demand";
import { pinned } from "../../rust/vec.ts";
import { CoreString } from "../bun-core/string/index.ts";
import { cloneUtf8 } from "../model/core/string.ts";
import type { JSValue } from "../model/jsc/js-value.ts";
import { SystemError__toErrorInstance } from "../model/jsc/system-error.ts";
import type { SystemError as SysSystemError } from "../sys/index.ts";
import type { UsBunVerifyErrorT } from "../uws-sys/index.ts";

export class SystemError implements Value {
  constructor(
    public errno: i32,
    /** label for errno */
    readonly code: CoreString,
    /** it is illegal to have an empty message */
    public message: CoreString,
    readonly path: CoreString,
    readonly syscall: CoreString,
    readonly hostname: CoreString,
    /** MinInt = no file descriptor */
    readonly fd: i32,
    readonly dest: CoreString,
  ) {}

  static from(e: Pinned<SysSystemError>): Pinned<SystemError> {
    "use cold";
    const { errno, code, message, path, syscall, hostname, fd, dest } = e;
    return new SystemError(errno, code, message, path, syscall, hostname, fd ?? -0x80000000, dest);
  }

  /**
   * Converts to a JS `Error`, consuming `self`. C++ only borrows the string
   * fields; `Drop` releases them when `self` goes out of scope. `.clone()`
   * first when two `Error`s are genuinely wanted.
   */
  toErrorInstance(this: Pinned<SystemError>): JSValue {
    return SystemError__toErrorInstance(this);
  }
}

/**
 * `uws.us_bun_verify_error_t.toJS` — wrap a uSockets handshake-verify error
 * (`{code,reason}` C strings) as a JS `SystemError`.
 *
 * LAYERING: lives here (not `uws_jsc`) so both
 * `bun_runtime` and `bun_sql_jsc` import the single canonical body — both
 * crates already depend on `bun_jsc` + `bun_uws`, and the body touches
 * nothing higher-tier.
 */
export function verifyErrorToJs(err: UsBunVerifyErrorT): JSValue {
  const code = err.codeBytes();
  const reason = err.reasonBytes();
  const code2 = cloneUtf8(code);
  const message = cloneUtf8(reason);
  const fallback = pinned(
    new SystemError(
      /* errno */ 0,
      code2,
      message,
      /* path */ CoreString.default(),
      /* syscall */ CoreString.default(),
      /* hostname */ CoreString.default(),
      /* fd */ -0x80000000,
      /* dest */ CoreString.default(),
    ),
  );
  return fallback.toErrorInstance();
}
