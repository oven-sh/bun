import assert from "node:assert";
import { checkpoint, log } from "../system/common.js";

function attempt(f) {
  try {
    return String(f());
  } catch (error) {
    return error.code ?? error.name;
  }
}
const whole = Buffer.from(Array.from({ length: 20 }, (_, n) => 120 + 5 * n));
const fresh = () => Buffer.from(whole).subarray(3, 13);
const NUMBERS = [
  0,
  -0,
  1,
  1.5,
  -0.5,
  -1,
  127,
  128,
  255,
  256,
  -128,
  -129,
  65535,
  2 ** 31,
  -(2 ** 31),
  2 ** 32 - 1,
  2 ** 32,
];
const withOrders = names => names.flatMap(name => [name + "LE", name + "BE"]);
function access(name, positions, values) {
  log(
    name,
    positions.map(at => attempt(() => fresh()["read" + name](at))),
  );
  for (const x of values) {
    const bytes = fresh();
    log(
      positions.map(at => attempt(() => bytes["write" + name](x, at))),
      bytes.toString("hex"),
    );
    const around = Buffer.from(bytes.buffer, bytes.byteOffset - 1, bytes.length + 2);
    assert.deepStrictEqual([around[0], around.at(-1)], [whole[2], whole[13]]);
  }
}
checkpoint();
for (const name of ["Int8", "UInt8", ...withOrders(["Int16", "UInt16", "Int32", "UInt32", "Float", "Double"])])
  access(name, [undefined, 0, -0, 1, 2, 3, 6, 7, 8, 9, 10, -1, 0.5, NaN, 2 ** 32], [...NUMBERS, Infinity, "5", true]);
for (const name of withOrders(["BigInt64"])) access(name, [0, 2], [0n, 1n, -1n, 2n ** 63n - 1n, -(2n ** 63n)]);
for (const name of withOrders(["BigUInt64"])) access(name, [0, 2], [0n, 1n, 2n ** 63n - 1n, 2n ** 63n, 2n ** 64n - 1n]);

for (const name of withOrders(["Int", "UInt"]))
  for (let size = 1; size <= 6; size++) {
    const least = name.startsWith("U") ? 0 : 256 ** size / -2;
    for (const x of [least, least + 1, 0, 1, Math.floor(least / 3), least + 256 ** size - 1]) {
      const bytes = fresh();
      log(bytes["write" + name](x, 10 - size, size), bytes["read" + name](10 - size, size), bytes.toString("hex"));
    }
  }

const PLACES = [undefined, 0, 1, 9, 10];
for (const at of [...PLACES, 11])
  for (const from of PLACES)
    for (const to of [...PLACES, 11]) {
      const [bytes, other] = [fresh(), Buffer.alloc(6)];
      log(
        bytes.copy(other, at, from, to),
        bytes.copy(bytes, at, from, to),
        other.toString("hex"),
        bytes.toString("hex"),
      );
      log(bytes.equals(fresh()), bytes.equals(other));
    }
