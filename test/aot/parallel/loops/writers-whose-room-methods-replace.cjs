// STATISTIC: VectorsOfViewsRead >= 7
// A loop writes into a view that a method may replace: what the stores into the field say is a view, though it is read by length and by place alone.
"use strict";
class Writer {
  constructor(size) {
    this.room = new Uint8Array(size);
    this.at = 0;
    this.grows = 0;
  }
  more() {
    const old = this.room,
      next = new Uint8Array(old.length * 2 + 1);
    for (let i = 0; i < old.length; i++) next[i] = old[i];
    this.room = next;
    this.grows++;
    return next;
  }
  text(text) {
    let room = this.room,
      at = this.at;
    for (let i = 0; i < text.length; i++) {
      if (at === room.length) room = this.more();
      room[at++] = text.charCodeAt(i);
    }
    this.at = at;
    return this;
  }
  number(n) {
    let room = this.room;
    do {
      if (this.at >= room.length) room = this.more();
      room[this.at++] = (n & 127) | (n > 127 ? 128 : 0);
      n >>>= 7;
    } while (n);
    return this;
  }
  run(v, n) {
    for (let i = 0; i < n; i++) {
      if (this.at >= this.room.length) this.more();
      this.room[this.at] = v + i;
      this.at++;
    }
    return this;
  }
  words(list) {
    for (const word of list) {
      let room = this.room;
      while (this.at + 4 > room.length) room = this.more();
      room[this.at] = word;
      room[this.at + 1] = word >> 8;
      room[this.at + 2] = word >> 16;
      room[this.at + 3] = word >>> 24;
      this.at += 4;
    }
    return this;
  }
  said() {
    let out = "";
    for (let i = 0; i < this.at; i++) out += this.room[i].toString(16).padStart(2, "0");
    return out + "/" + this.room.length + "/" + this.grows;
  }
}
class Reals {
  constructor() {
    this.room = new Float64Array(2);
    this.n = 0;
  }
  more() {
    const next = new Float64Array(this.room.length * 2);
    next.set(this.room);
    this.room = next;
    return next;
  }
  add(list) {
    for (let i = 0; i < list.length; i++) {
      if (this.n === this.room.length) this.more();
      this.room[this.n++] = list[i];
    }
    return this.n;
  }
  sum() {
    let s = 0;
    for (let i = 0; i < this.n; i++) s += this.room[i];
    return s;
  }
  scaled(by) {
    const room = this.room;
    for (let i = 0; i < this.n; i++) room[i] *= by;
    return this.sum();
  }
}
for (let k = 0; k < 80; k++) {
  new Writer(k & 3)
    .text("some text " + k)
    .number(k * 1000)
    .run(k, 9)
    .words([k, -k])
    .said();
  const reals = new Reals();
  reals.add([k, 0.5, 2, 3, 4]);
  reals.scaled(0.5);
}
for (const size of [0, 1, 3, 64])
  console.log(
    new Writer(size).text("abc").said(),
    new Writer(size).number(300).number(0).said(),
    new Writer(size).run(250, 9).said(),
    new Writer(size).words([1, -2, 2 ** 31]).said(),
    new Writer(size).text("").text("\u00ff\u4e2d").run(1, 0).said(),
  );
const reals = new Reals();
console.log(
  reals.add([1, 2.5, -0]),
  reals.sum(),
  reals.add(["4", null, undefined, 1e9]),
  reals.scaled(2),
  reals.room.length,
);
// What replaces the room is a list, a view of another kind, a shorter one, nothing, or throws.
const kinds = {
  list: w => {
    w.room = Array.from(w.room);
  },
  words: w => {
    w.room = new Int32Array(8);
  },
  clamped: w => {
    w.room = new Uint8ClampedArray(6);
  },
  shorter: w => {
    w.room = w.room.subarray(0, 1);
  },
  buffer: w => {
    w.room = Buffer.alloc(5);
  },
  object: w => {
    w.room = { length: 4 };
  },
  text: w => {
    w.room = "text";
  },
  nothing: w => {
    w.room = null;
  },
  frozen: w => {
    w.room = Object.freeze([1, 2]);
  },
  gone: w => {
    structuredClone(w.room.buffer, { transfer: [w.room.buffer] });
  },
};
for (const [name, change] of Object.entries(kinds)) {
  const out = [];
  for (const way of [w => w.text("xyz"), w => w.run(9, 3), w => w.number(5000)]) {
    const writer = new Writer(2);
    writer.at = 1;
    change(writer);
    let turns = 0;
    writer.more = function () {
      if (++turns > 2) throw new RangeError("room");
      const next = new Uint8Array(9);
      this.room = next;
      this.grows++;
      return next;
    };
    try {
      way(writer);
      out.push(writer.at + ":" + Array.from({ length: 5 }, (_, i) => String(writer.room[i])).join());
    } catch (error) {
      out.push(error.constructor.name + writer.at);
    }
  }
  console.log(name, out.join(" "));
}
let order = "";
const asked = new Writer(2);
let held = new Uint8Array(3);
Object.defineProperty(asked, "room", {
  get() {
    order += "g";
    return held;
  },
  set(v) {
    order += "s";
    held = v;
  },
});
console.log(asked.run(1, 4).at, asked.text("ab").at, order, held.length);
class Bounded extends Writer {
  more() {
    const next = super.more();
    if (next.length > 20) throw new RangeError("full");
    return next;
  }
}
try {
  new Bounded(4).run(0, 50);
} catch (error) {
  console.log(error.message);
}
