"use on demand";
"use among threads";

export class ThrownNotCopied {
  constructor(readonly error: true) {}
}

export class ThrownRangeUsize {
  constructor(readonly error: [usize, usize]) {}
}

export class ThrownUnsupportedNode {
  constructor(readonly error: string) {}
}
