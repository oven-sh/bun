"use on demand";

export const enum Http1ErrorError {
  MalformedHead,
  HeadTooLong,
  MalformedChunk,
}

export class ThrownHttp1ErrorError {
  constructor(readonly error: Http1ErrorError) {}
}
