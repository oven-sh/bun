"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { ValidatorIgnoreAsHandler } from "../behind.ts";
import { Mode, Options, ThrownValidatorSyntaxError, validatePattern } from "../regex/validator.ts";

/** ESLint's `REGEXPP_LATEST_ECMA_VERSION`. */
export const REGEXPP_LATEST_ECMA_VERSION: u32 = 2025;

/** The `flag` of `isValidWithUnicodeFlag`. */
export const enum UnicodeFlag {
  U,
  V,
}

/**
 * ESLint's `isValidWithUnicodeFlag`: true if `pattern` is valid with the flag `u` or `v`. It's false if
 * `ecmaVersion`, which is `file.language().ecmaVersion`, doesn't have the flag. Upstream's default for `flag` is
 * `u`.
 */
export function isValidWithUnicodeFlag(ecmaVersion: u32, pattern: Bytes, flag: UnicodeFlag): boolean {
  let firstVersion: u32;
  let mode: Mode;
  if (flag === UnicodeFlag.U) {
    firstVersion = 2015;
    mode = new Mode(true, false);
  } else {
    firstVersion = 2024;
    mode = new Mode(false, true);
  }
  const options = Options.getEcmaVersion(Math.min(ecmaVersion, REGEXPP_LATEST_ECMA_VERSION));
  if (ecmaVersion < firstVersion) return false;
  let result: true | ThrownValidatorSyntaxError;
  try {
    validatePattern(pattern, mode, options, new ValidatorIgnoreAsHandler());
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
    result = e;
  }
  return !(result instanceof ThrownValidatorSyntaxError);
}
