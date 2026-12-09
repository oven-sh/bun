"use on demand";

export class Room9Usize implements Value {
  constructor(readonly all: Inline<Lasting<usize[]>, 9>) {}
}

export class ThrownStrAndString {
  constructor(readonly error: [string, string]) {}
}

export class ThrownUnparsable {
  constructor(readonly error: string) {}
}
