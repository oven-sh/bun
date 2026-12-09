"use on demand";

export const enum HpackErrorError {
  Malformed,
  FieldTooLong,
}

export class ThrownHpackErrorError {
  constructor(readonly error: HpackErrorError) {}
}
