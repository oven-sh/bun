"use dough";
import { Duplex } from "node:stream";

class DuplexSide extends Duplex {
  #other;
  #done;

  static pair(options) {
    const a = new DuplexSide(options), b = new DuplexSide(options);
    a.#other = b;
    b.#other = a;
    return [a, b];
  }

  _read() {
    const done = this.#done;
    this.#done = undefined;
    done?.();
  }

  _write(chunk, encoding, done) {
    if (chunk.length === 0) return process.nextTick(done);
    this.#other.push(chunk);
    this.#other.#done = done;
  }

  _final(done) {
    this.#other.on("end", done);
    this.#other.push(null);
  }
}

export function duplexPair(options) {
  return DuplexSide.pair(options);
}
