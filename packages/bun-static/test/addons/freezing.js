// An addon freezes or seals an object of which the engine has a copy.
const loaded = { exports: {} };
process.dlopen(loaded, process.argv[2]);
const addon = loaded.exports;

const makers = {
  buffer: () => Buffer.alloc(0),
  bytes: () => new ArrayBuffer(1),
  promise: () => new Promise(() => {}),
  pattern: () => /a/g,
  url: () => new URL("http://a/"),
  date: () => new Date(0),
};
const alive = [];
const keep = o => (alive.push(o), addon.refer(o));
for (const [kind, make] of Object.entries(makers)) {
  for (const close of [addon.freezeAt, addon.sealAt]) {
    const o = Object.assign(make(), { label: 1 });
    console.log(kind, close(keep(o)), Object.isSealed(o), Reflect.set(o, "label", 2), o.label);
  }
}

// The property is added after the object has crossed.
for (const o of [makers.date(), makers.bytes()]) {
  const index = keep(o);
  o.label = 1;
  console.log(addon.freezeAt(index), addon.readByName(index));
}
