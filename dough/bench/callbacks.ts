import { measure } from "./harness.ts";

class Emitter {
  private readonly listeners: ((x: i32) => i32)[] = [];
  on(listener: Own<(x: i32) => i32>): void {
    this.listeners.push(listener);
  }
  emit(x: i32): i32 {
    let sum: i32 = 0;
    for (const listener of this.listeners) sum = (sum + listener(x)) | 0;
    return sum;
  }
}

measure(8, () => {
  let total: i32 = 0;
  for (let round = 0; round < 200000; round++) {
    const emitter = new Emitter();
    let calls: i32 = 0;
    for (let i = 0; i < 4; i++) emitter.on(x => (x ^ i) + round);
    emitter.on(x => (calls = (calls + x) | 0));
    emitter.on(x => x >> 1);
    for (let x = 0; x < 20; x++) total = (total + emitter.emit(x)) | 0;
  }
  return total;
});
