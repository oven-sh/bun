"use on demand";
"use among threads";
import { rotateLeftU64 } from "../../../../../rust/integers.ts";
import { u64 } from "dough";
import { fold } from "../../../types.ts";

export class SemaLanes implements Value {
  constructor(public value: [u64, u64]) {}

  copy(): SemaLanes {
    return new SemaLanes(this.value);
  }

  add(this: Pinned<SemaLanes>, word: u64): void {
    "use inline";
    this.value = [fold(this.value[0] ^ word, 0x9e3779b97f4a7c15n), this.value[1]];
    this.value = [this.value[0], fold(rotateLeftU64(this.value[1], 23) ^ word, 0xc2b2ae3d27d4eb4fn)];
  }
}

export const LANES_START: Pinned<SemaLanes> = new SemaLanes([0x243f6a8885a308d3n, 0x13198a2e03707344n]);
