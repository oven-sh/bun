// STATISTIC: ViewsOfCalleesToldApart >= 1
function sendBits(state, value, length) {
  if (state.valid > 16 - length) {
    state.bits |= (value << state.valid) & 0xffff;
    state.out.push(state.bits);
    state.bits = value >> (16 - state.valid);
    state.valid += length - 16;
  } else {
    state.bits |= (value << state.valid) & 0xffff;
    state.valid += length;
  }
}
function sendCode(state, c, tree) {
  sendBits(state, tree[c * 2], tree[c * 2 + 1]);
}
function compress(state, tree) {
  let at = 0;
  if (state.count !== 0) {
    do {
      const c = state.codes[at];
      at++;
      if (c === 99) sendBits(state, c, 7);
      else sendCode(state, c, tree);
    } while (at < state.count);
  }
  sendCode(state, 0, tree);
}
const fixed = new Array(80);
for (let i = 0; i < fixed.length; i++) fixed[i] = i % 2 ? 7 : i;
function flush(state) {
  if (state.usesFixedTree) compress(state, fixed);
  else compress(state, state.tree);
}
const bag = { flush };
const flushed = bag[JSON.parse('"flush"')];
const pairs = [];
for (let i = 0; i < 40; i++) pairs.push((i * 37) % 120, 5 + (i % 4));
const codes = Array.from({ length: 300 }, (_, i) => (i % 11 === 0 ? 99 : (i * 7) % 40));
const log = [];
const trees = {
  list: () => [...pairs],
  doubles: () => pairs.map(v => v + 0.5),
  mixed: () => pairs.map((v, i) => (i % 9 ? v : String(v))),
  holes: () => {
    const list = [...pairs];
    delete list[6];
    return list;
  },
  bytes: () => Uint8Array.from(pairs),
  clamped: () => Uint8ClampedArray.from(pairs),
  words: () => Uint16Array.from(pairs),
  signed: () => Int8Array.from(pairs),
  shorts: () => Int16Array.from(pairs),
  ints: () => Int32Array.from(pairs),
  uints: () => Uint32Array.from(pairs, v => v + 0xfffffff0),
  floats: () => Float32Array.from(pairs),
  float64: () => Float64Array.from(pairs, v => v + 0.25),
  buffer: () => Buffer.from(pairs),
  big: () => BigInt64Array.from(pairs, BigInt),
  short: () => Uint16Array.from(pairs.slice(0, 9)),
  empty: () => new Uint16Array(0),
  detached: () => {
    const view = Uint16Array.from(pairs);
    structuredClone(view.buffer, { transfer: [view.buffer] });
    return view;
  },
  tracking: () => {
    const view = new Uint16Array(new ArrayBuffer(160, { maxByteLength: 320 }));
    view.set(pairs);
    return view;
  },
  shared: () => {
    const view = new Uint16Array(new SharedArrayBuffer(160));
    view.set(pairs);
    return view;
  },
  subclass: () => {
    class Tree extends Uint16Array {}
    return Tree.from(pairs);
  },
  object: () => Object.assign({}, pairs),
  getter: () =>
    Object.defineProperty([...pairs], 7, {
      get() {
        log.push("get");
        return 6;
      },
    }),
  proxy: () =>
    new Proxy([...pairs], {
      get(target, key) {
        log.push(key);
        return target[key];
      },
    }),
  args: () =>
    (function () {
      return arguments;
    })(...pairs),
  string: () => "0123456789".repeat(8),
  nothing: () => null,
  absent: () => undefined,
};
const run = (tree, count) => {
  const state = { valid: 0, bits: 0, out: [], count, codes, tree, usesFixedTree: tree === trees };
  log.length = 0;
  try {
    flushed(state);
  } catch (error) {
    state.out.push(error.name);
  }
  return [
    state.out.length,
    state.out.slice(0, 6).join(),
    state.out.at(-1),
    state.bits,
    state.valid,
    log.length,
    log.slice(0, 4).join(),
  ].join(" | ");
};
for (let turn = 0; turn < 40; turn++)
  for (const [name, make] of Object.entries(trees))
    for (const count of [300, 1, 0]) {
      const said = run(make(), count);
      run(trees, count);
      if (turn === 0 || turn === 39) console.log(name, count, said);
    }
const shrinking = new Uint16Array(new ArrayBuffer(160, { maxByteLength: 320 }));
shrinking.set(pairs);
const state = {
  valid: 0,
  bits: 0,
  count: 300,
  codes,
  tree: shrinking,
  usesFixedTree: false,
  out: {
    pushed: [],
    push(bits) {
      this.pushed.push(bits);
      if (this.pushed.length === 20) shrinking.buffer.resize(16);
    },
  },
};
try {
  flushed(state);
} catch (error) {
  console.log(error.name);
}
console.log(state.out.pushed.length, state.out.pushed.join(), state.bits, state.valid);
console.log(run(trees, 300));
