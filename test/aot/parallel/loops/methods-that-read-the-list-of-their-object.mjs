// STATISTIC: BodiesCopiedForElementsOfFields >= 1
const bag = {};
bag.make = function () {
  function Reader(list, at, length) {
    this.list = list;
    this.at = at;
    this.length = length;
  }
  Reader.prototype.read = function () {
    if (this.length - this.at < 4) {
      if (this.at >= this.length) throw RangeError("end at " + String(this.at));
      if (this.list[this.at] >= 128) return -1;
    }
    var list = this.list,
      at = this.at,
      value = list[at] & 127;
    if (list[at++] < 128) {
      this.at = at;
      return value;
    }
    value |= (list[at] & 127) << 7;
    if (list[at++] < 128) {
      this.at = at;
      return value;
    }
    value |= (list[at] & 127) << 14;
    if (list[at++] < 128) {
      this.at = at;
      return value;
    }
    for (var i = 0; i < 3; ++i) {
      if (at >= this.length) {
        this.at = at;
        throw RangeError("inside");
      }
      if (list[at++] < 128) {
        this.at = at;
        return value;
      }
    }
    this.at = at;
    throw Error("too long");
  };
  return Reader;
};
const Reader = bag[JSON.parse('"make"')]();
Reader.more = [];
const bytes = [];
for (let i = 0; i < 400; i++) {
  let v = (i * 7919) % 70000;
  while (v > 127) {
    bytes.push((v & 127) | 128);
    v >>>= 7;
  }
  bytes.push(v);
}
function readAll(reader, most) {
  const out = [];
  try {
    while (reader.at < reader.length && out.length < most) out.push(reader.read());
  } catch (error) {
    out.push(error.name + " " + error.message);
  }
  return out.length + ":" + out.slice(0, 8).join() + ":" + out.at(-1) + ":" + String(reader.at);
}
const log = [];
const logged = (name, list) =>
  new Proxy(list, {
    get(target, key) {
      log.push(name + String(key));
      return target[key];
    },
  });
const lists = {
  bytes: () => Uint8Array.from(bytes),
  buffer: () => Buffer.from(bytes),
  array: () => [...bytes],
  clamped: () => Uint8ClampedArray.from(bytes),
  words: () => Int32Array.from(bytes),
  doubles: () => Float64Array.from(bytes),
  signed: () => Int8Array.from(bytes),
  texts: () => bytes.map(String),
  holes: () => [1, , 200, , 5, 6],
  string: () => "12345678",
  nothing: () => null,
  object: () => ({
    0: 5,
    1: 200,
    2: 1,
    get 3() {
      log.push("get 3");
      return 7;
    },
  }),
  proxy: () => logged("list ", [1, 200, 3, 4, 5]),
  odd: () => [
    1,
    {
      valueOf() {
        log.push("value");
        return 9;
      },
    },
    3n,
    Symbol.iterator,
  ],
  short: () => Uint8Array.of(1, 200),
  detached: () => {
    const list = Uint8Array.of(1, 2, 3, 4, 5);
    structuredClone(list.buffer, { transfer: [list.buffer] });
    return list;
  },
};
for (let turn = 0; turn < 2; turn++)
  for (const [name, make] of Object.entries(lists))
    for (const at of [
      0,
      1,
      -0,
      1.5,
      -1,
      "1",
      undefined,
      {
        valueOf() {
          log.push("at");
          return 1;
        },
      },
      1n,
    ])
      for (const length of [
        5,
        bytes.length,
        "6",
        {
          valueOf() {
            log.push("length");
            return 4;
          },
        },
        undefined,
      ]) {
        log.length = 0;
        const said = readAll(new Reader(make(), at, length), 600);
        console.log(name, String(typeof at), String(typeof length), said, log.length, log.slice(0, 6).join());
      }
class Below extends Reader {
  read() {
    return super.read() + 1000000;
  }
}
console.log(readAll(new Below(Uint8Array.from(bytes), 0, bytes.length), 500));
const frozen = Object.freeze(new Reader(Uint8Array.from(bytes), 0, bytes.length));
try {
  console.log(frozen.read(), frozen.at);
} catch (error) {
  console.log(error.name);
}
const watched = new Reader(Uint8Array.from(bytes), 0, bytes.length);
let stores = 0,
  at = 0;
Object.defineProperty(watched, "at", {
  get() {
    return at;
  },
  set(to) {
    stores++;
    at = to;
  },
});
console.log(readAll(watched, 500), stores);
console.log(readAll(logged("", new Reader(Uint8Array.from(bytes), 0, 9)), 3), log.join());
for (const other of [
  { list: [7], at: 0, length: 9 },
  Object.assign(Object.create(Reader.prototype), { length: 9, at: 0, list: Uint8Array.of(8) }),
])
  console.log(Reader.prototype.read.call(other), other.at);
try {
  Reader.prototype.read.call(null);
} catch (error) {
  console.log(error.name);
}
