"use on demand";
"use among threads";

export class ThrownRejected implements Value {
  constructor(readonly error: true) {}
}
