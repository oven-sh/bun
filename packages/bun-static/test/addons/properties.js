// An addon changes the properties of objects that reach the engine as copies.
const loaded = { exports: {} };
process.dlopen(loaded, process.argv[2]);
const { label, labelAt, rearrange, refer } = loaded.exports;

for (const make of [() => Buffer.alloc(1), () => new Float64Array(1), () => new ArrayBuffer(1), () => new Date(0)]) {
  const [plain, marked, kept] = [make(), Object.assign(make(), { label: 0, old: 0 }), Object.assign(make(), { n: 0 })];
  console.log(label(plain), label(marked), rearrange(marked));
  plain.label++;
  console.log(plain.label, label(plain));
  kept.gone = true;
  const index = refer(kept);
  kept.n++;
  delete kept.gone;
  labelAt(index);
  kept.label++;
  labelAt(index);
  for (const o of [plain, marked, kept]) console.log(Object.entries(o).join(" "));
  const lazy = Object.defineProperty(make(), "label", {
    set: value => void Object.defineProperty(lazy, "label", { value }),
    configurable: true,
  });
  console.log(label(lazy), lazy.label);
}
