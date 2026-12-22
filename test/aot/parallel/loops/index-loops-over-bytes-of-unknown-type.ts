// STATISTIC: ArrayOrUint8ArrayLoopsVersioned >= 2
const said: unknown[] = [];
const held: any[] = [];
function outOfSight(value: unknown): any {
  held[0] = value;
  return (globalThis as any)[JSON.parse('"heldOutOfSight"')][0];
}
(globalThis as any).heldOutOfSight = held;

const unmask = (bytes: any, mask: any, length: any) => {
  for (let i = 0; i < length; i++) bytes[i] ^= mask[i & 3];
};
const addThree = (list: any) => {
  for (let i = 0; i < list.length; i++) list[i] += 3;
};
const halve = (list: any) => {
  for (let i = 0; i < list.length; i++) list[i] /= 2;
};
const countUp = (list: any) => {
  for (let i = 0; i < list.length; i++) list[i]++;
};
const fillIn = (list: any) => {
  for (let i = 0; i < 6; i++) list[i] ||= i * 10;
};
const shift = (list: any, from: any, to: any) => {
  for (let i = from; i < to; i++) list[i] <<= 1;
};
const sum = (list: any) => {
  let total = 0;
  for (let i = 0; i < list.length; i++) total += list[i];
  return total;
};
const crc = (list: any) => {
  let c = -1;
  for (let i = 0; i < list.length; i++) c = (((c ^ list[i]) & 255) * 31) ^ (c >>> 8);
  return c >>> 0;
};
const copy = (list: any, mask: any) => {
  const made = new Uint8Array(list.length);
  for (let i = 0; i < list.length; i++) made[i] = list[i] ^ mask[i & 3];
  return made;
};

const show = (value: any) =>
  value && typeof value === "object"
    ? value.constructor?.name +
      ":" +
      Array.from(
        Array.isArray(value) || ArrayBuffer.isView(value) ? (value as any) : Object.values(value),
        String,
      ).join()
    : String(value);
const attempt = (run: () => unknown) => {
  try {
    const answer = run();
    said.push(show(answer));
  } catch (error: any) {
    said.push(error.constructor.name);
  }
};
class Mine extends Uint8Array {}
const numbers = [250, 3, 77, 128, 9, 0, 41];
const makers: (() => any)[] = [
  () => new Uint8Array(numbers),
  () => Buffer.from(numbers),
  () => new Mine(numbers),
  () => new Uint8ClampedArray(numbers),
  () => new Int16Array(numbers),
  () => new Float64Array(numbers),
  () => [...numbers],
  () => [1, , 3, , 5],
  () => [1.5, "2", null, undefined, true, [7]],
  () => [],
  () => "text",
  () => ({ 0: 1, 1: "a", length: 3 }),
  () => Object.freeze([1, 2, 3]),
  () => new Proxy([1, 2, 3], {}),
  () => new BigInt64Array(3),
  () => Object.assign([1, 2, 3], { extra: 1 }),
];
const masks = [Uint8Array.of(1, 2, 3, 255), [1, 2, 3, 255], Buffer.of(9, 8, 7, 6), ["1", {}, null, 2.5]];
for (let round = 0; round < 2; round++) {
  for (const make of makers) {
    for (const mask of masks) {
      attempt(() => {
        const value = outOfSight(make());
        unmask(value, mask, 5);
        return value;
      });
      attempt(() => {
        const value = outOfSight(make()).slice(0, 4);
        unmask(value, outOfSight(mask), value.length);
        return value;
      });
      attempt(() => copy(outOfSight(make()), mask));
    }
    for (const run of [addThree, halve, countUp, fillIn])
      attempt(() => {
        const value = outOfSight(make());
        run(value);
        return value;
      });
    attempt(() => {
      const value = outOfSight(make());
      shift(value, 1, 9);
      return value;
    });
    attempt(() => sum(outOfSight(make())));
    attempt(() => crc(outOfSight(make())));
  }
}
for (const nothing of [null, undefined])
  for (const run of [addThree, countUp, fillIn]) attempt(() => run(outOfSight(nothing)));
attempt(() => unmask(outOfSight(null), masks[0], 0));
attempt(() => unmask(outOfSight(new Uint8Array(3)), outOfSight(undefined), 3));

const turns: string[] = [];
const key = (name: string) => ({
  toString() {
    turns.push(name);
    return name;
  },
  valueOf() {
    turns.push("value");
    return 9;
  },
});
const underKeys = (list: any, keys: any) => {
  for (let i = 0; i < keys.length; i++) list[keys[i]] += 1;
};
attempt(() => {
  const list = outOfSight([1, 2, 3]);
  underKeys(list, [0, "1", key("2"), 1.5, -1, Symbol.iterator]);
  return list;
});
attempt(() => {
  const list = outOfSight(new Uint8Array([1, 2, 3]));
  underKeys(list, [0, "1", key("2"), 1.5, -1]);
  return list;
});
said.push(turns.join(), Object.keys(held[0]).join());
const stepped = (list: any) => {
  for (let at: any = 0; at < 3; at = at === 0 ? "1" : 2) {
    list[at] -= 1;
    if (at === 2) break;
  }
};
attempt(() => {
  const list = outOfSight(new Uint8Array([0, 5, 9]));
  stepped(list);
  return list;
});
attempt(() => {
  const list = outOfSight([0, 5, 9]);
  stepped(list);
  return list;
});
let detached = new Uint8Array([1, 2, 3, 4]);
attempt(() => {
  const list = outOfSight(detached);
  for (let i = 0; i < 4; i++) {
    list[i] += 1;
    if (i === 1) structuredClone(detached.buffer, { transfer: [detached.buffer] });
  }
  return list.length;
});
console.log(said.join(" | "));
export {};
