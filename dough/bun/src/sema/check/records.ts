"use on demand";
"use among threads";

export class ThrownClassIdAndBool implements Value {
  constructor(readonly error: [u32, boolean]) {}
}

export class ThrownTaskOpen implements Value {
  constructor(readonly error: true) {}
}
