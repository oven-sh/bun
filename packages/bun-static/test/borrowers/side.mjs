// The program and the engine each run this. Every step takes a slot and two numbers.
export function newSide() {
  const slots = [];
  const [weakly, refs] = [new WeakMap(), []];
  const CLASSES = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array];
  CLASSES.push(Float32Array, Float64Array);
  const isView = x => ArrayBuffer.isView(x);
  const bufferOf = x => (isView(x) ? x.buffer : x);
  const makers = [
    n => Buffer.alloc(n),
    n => Buffer.from("x".repeat(n)),
    n => Buffer.concat([Buffer.alloc(n)]),
    n => new TextEncoder().encode("y".repeat(n)),
    (n, kind) => new CLASSES[kind % CLASSES.length](n),
    (n, kind) => new CLASSES[kind % CLASSES.length](n + 1).subarray(1),
  ];
  const describe = x =>
    isView(x)
      ? `${x[Symbol.toStringTag]} ${Buffer.isBuffer(x)} ${x.byteOffset} ${x.length} ${x[0]} ${x[x.length - 1]}`
      : `${x?.byteLength} ${x?.detached}`;
  const steps = {
    make(at, a, b) {
      const view = makers[a % makers.length](b % 16 ? b % 23 : b % 9000, a >> 4);
      for (let n = 0; n < view.length; n++) view[n] = (a + n) % 100;
      slots[at] = view;
    },
    drop: at => void (slots[at] = undefined),
    look: at => describe(slots[at]),
    write(at, a) {
      if (slots[at]?.length) slots[at][a & 1 ? 0 : slots[at].length - 1] = a % 101;
    },
    fill(at, a) {
      if (slots[at]?.length) slots[at].fill(a % 101);
    },
    find: at => slots.findIndex(x => x && x === slots[at]),
    findBuffer: at => (slots[at] ? slots.indexOf(bufferOf(slots[at])) : -1),
    buffer: (at, a) => void (slots[a % slots.length] = bufferOf(slots[at])),
    slice(at, a, b) {
      const x = slots[at];
      if (x?.byteLength) slots[a % slots.length] = isView(x) ? x.subarray(b & 1) : new Uint8Array(x);
    },
    detach(at, a, b) {
      const buffer = bufferOf(slots[at]);
      if (!buffer || buffer.detached) return;
      slots[a % slots.length] = b & 1 ? buffer.transfer() : structuredClone(buffer, { transfer: [buffer] });
      return buffer;
    },
    note: (at, a) => void (slots[at] && weakly.set(slots[at], a)),
    noted: at => weakly.get(slots[at]),
    refer: (at, a) => void (slots[at] && (refs[a % 16] = new WeakRef(slots[at]))),
    referred: at => refs.findIndex(ref => slots[at] && ref?.deref() === slots[at]),
    // Overwrites what has been freed.
    churn(at, a) {
      const all = [];
      for (let n = 0; n < 300; n++) all.push(new Uint8Array(1 + ((a + n) % 200)).fill(255));
      return all.length;
    },
  };
  return {
    begin: count => void Array.from({ length: count }, () => slots.push(undefined)),
    step: (name, at, a, b) => steps[name](at, a, b),
    get: at => slots[at],
    set: (at, x) => void (slots[at] = x),
    visit: (at, f) => f(slots[at]),
    describe,
  };
}
