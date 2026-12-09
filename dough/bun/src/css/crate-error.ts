"use on demand";
"use among threads";

export const enum CrateErrorError {
  Overflow,
  InvalidCharacter,
  UnsupportedCSSTarget,
}

export class ThrownCrateErrorError implements Value {
  constructor(readonly error: CrateErrorError) {}
}
