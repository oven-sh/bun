// Each case reads bytes by their address, when only a variable that is not read again has the buffer.

import { ptr, read } from "bun:ffi";

const make = (byte = 1) => new Uint8Array(1e5 + process.argv.length).fill(byte);
/** The last buffer that `ptr` has got stays anyway. */
function locate(bytes) {
  let first;
  for (const each of [bytes, ...process.argv.map(() => make(7))]) {
    const address = ptr(each);
    first ??= address;
  }
  return first;
}
function reuse() {
  for (let round = 0; round < 3; round++) {
    Bun.gc(true);
    for (let n = 0; n < 50; n++) locate(make(7));
  }
}
async function wait() {
  for (let round = 0; round < 2; round++) {
    await new Promise(resolve => setImmediate(resolve));
    reuse();
  }
}
const ignore = value => typeof value;
const lost = [];
function check(name, address) {
  reuse();
  if (read.u8(address, 63) !== 1) lost.push(name);
}

function local() {
  const bytes = make();
  check("local", locate(bytes));
}
function renamed() {
  let bytes = make();
  const address = locate(bytes);
  const old = bytes;
  bytes = make();
  check("renamed", address);
}
function listed() {
  const [keep, addresses] = [[], []];
  for (let n = 0; n < 3; n++) {
    const bytes = make();
    keep.push(bytes);
    addresses.push(locate(bytes));
  }
  check("listed", addresses[0]);
}
function indexed() {
  const all = [make(), make()];
  const addresses = [];
  let bytes = all[0];
  addresses.push(locate(bytes));
  bytes = all[1];
  addresses.push(locate(bytes));
  check("indexed", addresses[0]);
}
class Struct {
  #bytes = make();
  get start() {
    return locate(this.#bytes);
  }
}
function owned() {
  const struct = new Struct();
  check("owned", struct.start);
}
function given(find) {
  const bytes = make();
  check("given", find(bytes));
}
function passedOn(...all) {
  check("passedOn", locate(...all));
}
function mapped() {
  const all = process.argv.map(() => make());
  const addresses = all.map(bytes => locate(bytes));
  check("mapped", addresses[0]);
}
function sibling() {
  const keep = [];
  const add = bytes => (keep.push(bytes), locate(bytes));
  const addresses = [add(make()), add(make())];
  return () => addresses[0];
}
function fresh(byte) {
  if (byte === undefined) return null;
  const bytes = make(0);
  for (let n = 0; n < 100; n++) bytes[n] = byte;
  return ptr(bytes);
}
function helped() {
  const addresses = [fresh(1), fresh(1)];
  check("helped", addresses[0]);
}
function* yielded() {
  const bytes = make();
  yield locate(bytes);
  ignore(bytes);
}
function captured() {
  const bytes = make();
  return async () => {
    const address = locate(bytes);
    await wait();
    check("captured", address);
  };
}
async function awaited(fails) {
  await using _ = { async [Symbol.asyncDispose]() {} };
  if (fails) throw new Error();
  const bytes = make();
  const address = ptr(bytes);
  await wait();
  check("awaited", address);
}
async function mentioned() {
  const bytes = make();
  const address = locate(bytes);
  try {
    await wait();
    check("mentioned", address);
  } finally {
    ignore(bytes);
  }
}
async function collected() {
  const [keep, addresses] = [[], []];
  for (let n = 0; n < 3; n++) {
    const bytes = make();
    keep.push(bytes);
    addresses.push(ptr(bytes));
  }
  await wait();
  check("collected", addresses[0]);
}
/** No way leads to its return. */
function last() {
  const bytes = make();
  check("last", locate(bytes));
  console.log("lost:", lost.join() || "none");
  process.exit(0);
}

local();
renamed();
listed();
indexed();
owned();
given(locate);
passedOn(make());
mapped();
helped();
const getAddress = sibling();
await wait();
check("sibling", getAddress());
for (const address of yielded()) check("yielded", address);
await captured()();
await awaited(true).catch(() => {});
await awaited(false);
await mentioned();
await collected();
last();
