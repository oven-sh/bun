"use on demand";

export const enum Opcode {
  Continue,
  Text,
  Binary,
  Res3,
  Res4,
  Res5,
  Res6,
  Res7,
  Close,
  Ping,
  Pong,
  ResB,
  ResC,
  ResD,
  ResE,
  ResF,
}

// From src/websocket/frame.rs:
// This code is based on https://github.com/frmdstryr/zhp/blob/a4b5700c289c3619647206144e10fb414113a888/src/websocket.zig
// Thank you @frmdstryr.
