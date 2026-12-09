import { measure } from "./harness.ts";

type Listener = (value: i32) => void;

class Emitter {
  private readonly listeners = new Map<string, Listener[]>();

  on(name: string, listener: Listener): void {
    const known = this.listeners.get(name);
    if (known === undefined) this.listeners.set(name, [listener]);
    else known.push(listener);
  }

  emit(name: string, value: i32): void {
    const known = this.listeners.get(name);
    if (known !== undefined) for (let i = 0; i < known.length; i++) known[i](value);
  }
}

class Stats {
  bytes = 0;
  calls = 0;
  most: i32 = 0;
}

const NAMES = ["data", "end", "error", "close", "drain", "readable"];

measure(8, () => {
  const stats = new Stats(), emitter = new Emitter();
  emitter.on("data", v => void (stats.bytes += v & 1023));
  emitter.on("data", () => void stats.calls++);
  emitter.on("drain", v => void (stats.most = Math.max(stats.most, v)));
  emitter.on("close", v => void (stats.calls += v & 1));
  emitter.on("end", () => void (stats.most = 0));
  let x: i32 = 1;
  for (let i = 0; i < 4000000; i++) {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    emitter.emit(NAMES[(x & 0x30000) !== 0 ? 0 : (x >>> 20) % 6], x);
  }
  return stats.bytes + stats.calls + stats.most;
});
