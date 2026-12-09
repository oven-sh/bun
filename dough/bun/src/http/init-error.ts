"use on demand";

export const enum InitError {
  FailedToOpenSocket,
  LoadCAFile,
  InvalidCAFile,
  InvalidCA,
  InvalidCRL,
}

export class ThrownInitError {
  constructor(readonly error: InitError) {}
}
