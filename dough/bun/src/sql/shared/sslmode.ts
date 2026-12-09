"use on demand";

/** `normalizeSSLMode` in src/js/internal/sql/options.ts maps what each driver accepts to these. */
export const enum SSLMode {
  Disable,
  Prefer,
  Require,
  VerifyCa,
  VerifyFull,
}
