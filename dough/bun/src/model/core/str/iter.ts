"use on demand";

export class SplitWhitespace implements Value {
  constructor(readonly value: string) {}

  withValue(value: string): SplitWhitespace {
    "use inline";
    return new SplitWhitespace(value);
  }
}
