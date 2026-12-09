"use on demand";
"use among threads";

export class ThrownParserFailed implements Value {
  constructor(readonly error: true) {}
}
