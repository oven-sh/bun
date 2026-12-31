// Flags: --aot-harden=proof-checks
// Optional calls of methods that the object lacks: the code around them may keep what it knows of other buffers.
class Holder {
  constructor(held) {
    this.held = held;
  }
  moveInLoop(turns) {
    for (let turn = 0; turn < turns; turn++) {
      if (typeof this.held === "object") {
        if (turn === 3) this.held?.buffer?.transfer?.();
      }
    }
    return 1;
  }
  storeInLoop(turns) {
    for (let turn = 0; turn < turns; turn++) {
      try {
        this.held?.items?.setUint8?.(0, turn);
        this.held?.items?.setFullYear?.(turn);
      } catch {}
    }
    return 1;
  }
}
const holder = new Holder({ length: 4, 0: 9 });
const bytes = new Uint8Array(8);
let lengths = "";
for (let turn = 0; turn < 3; turn++) {
  lengths += bytes.length;
  holder.moveInLoop(9);
  holder.storeInLoop(9);
  lengths += bytes.length;
}
console.log(lengths);

const gaining = new Holder({ length: 4, 0: 9 });
gaining.moveInLoop(9);
gaining.held.buffer = bytes.buffer;
console.log(bytes.length, gaining.moveInLoop(9), bytes.length);
