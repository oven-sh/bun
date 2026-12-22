// STATISTIC: ForOfLoopsVersionedByIterable >= 1
const said: unknown[] = [];
function hidden<T>(value: T): any {
  return ({ value } as any)[JSON.parse('"value"')];
}

const checksum = (bytes: any) => {
  let x = 1,
    y = 0;
  for (const value of bytes) {
    x = (x + value) % 65521;
    y = (y + x) % 65521;
  }
  return y * 65536 + x;
};
const mixed = (bytes: any) => {
  let hash = 0x811c9dc5;
  for (const value of bytes) {
    hash ^= value;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash;
};
const inHex = (bytes: any) => {
  let text = "";
  for (const value of bytes) text += value.toString(16).padStart(2, "0");
  return text;
};
const untilZero = (bytes: any) => {
  let sum = 0;
  for (const value of bytes) {
    if (value === 0) break;
    sum = (sum * 31 + value) | 0;
  }
  return sum;
};
const findBelow = (bytes: any, limit: number) => {
  for (const value of bytes) {
    if (value * 2 < limit) return value;
  }
  return "none";
};
const meeting = (bytes: any, act: (turn: number) => void) => {
  let sum = 0,
    turn = 0;
  for (const value of bytes) {
    sum = (sum * 3 + value) % 100003;
    act(turn++);
  }
  return sum + ":" + turn;
};

class Upwards extends Uint8Array {}
class Twice extends Uint8Array {
  *[Symbol.iterator](): any {
    for (let i = 0; i < this.length; i++) yield this[i]! * 2;
  }
}
const data = Array.from({ length: 300 }, (_, i) => (i * 7 + 3) & 255);
const kinds: unknown[] = [
  data,
  new Uint8Array(data),
  Buffer.from(data),
  new Upwards(data),
  new Twice(data),
  new Uint8ClampedArray(data),
  new Int8Array(data),
  new Float64Array(data.map(value => value / 3)),
  new Set(data),
  new Map([[1, 2]]).keys(),
  data.values(),
  (function* () {
    yield* data;
  })(),
  [],
  new Uint8Array(0),
  [1, , 3],
  [1.5, "2", null, undefined, true],
  "123",
  new Uint8Array(data).subarray(5, 20),
  new Proxy([1, 2, 3], {}),
  arguments0(1, 2, 3),
];
function arguments0(..._: number[]) {
  return (
    function (this: unknown) {
      return arguments;
    } as any
  )(1, 2, 3);
}
const same = (run: () => unknown) => {
  try {
    return run();
  } catch (error: any) {
    return error.constructor.name;
  }
};
for (let round = 0; round < 3; round++) {
  for (const kind of kinds) {
    const bytes = hidden(kind);
    const again = () =>
      typeof bytes === "object" && typeof bytes.next === "function" ? data.slice(0, 9).values() : bytes;
    said.push(
      same(() => checksum(again())),
      same(() => mixed(again())),
      same(() => inHex(again())),
      same(() => untilZero(again())),
      same(() => findBelow(again(), 10)),
    );
  }
}
for (const bad of [1, null, undefined, {}, { [Symbol.iterator]: 1 }]) said.push(same(() => checksum(hidden(bad))));

const growing = [1, 2, 3];
said.push(
  meeting(hidden(growing), turn => {
    if (turn < 5) growing.push(turn);
  }),
);
const written = new Uint8Array([1, 2, 3, 4]);
said.push(
  meeting(hidden(written), turn => {
    written[3] = turn + 40;
  }),
);
const resizable = new ArrayBuffer(4, { maxByteLength: 64 });
const tracking = new Uint8Array(resizable).fill(9);
said.push(
  meeting(hidden(tracking), turn => {
    if (turn === 1) resizable.resize(12);
  }),
);
said.push(
  meeting(hidden(tracking), turn => {
    if (turn === 3) resizable.resize(2);
  }),
);
const moved = new Uint8Array([5, 6, 7, 8]);
said.push(
  same(() =>
    meeting(hidden(moved), turn => {
      if (turn === 1) structuredClone(moved.buffer, { transfer: [moved.buffer] });
    }),
  ),
);
said.push(same(() => checksum(hidden(moved))));
const own = new Uint8Array([1, 2, 3]);
(own as any)[Symbol.iterator] = function* () {
  yield 100;
};
said.push(checksum(hidden(own)));
Object.setPrototypeOf(tracking, Array.prototype);
said.push(same(() => checksum(hidden(tracking))));
console.log(said.join(" | "));
export {};
