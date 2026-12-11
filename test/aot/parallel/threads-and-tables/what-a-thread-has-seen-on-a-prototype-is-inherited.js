// `if (!prototype.member) prototype.member = ..; object.member()`, where another thread has added the member just now.
// Env: BUN_JSC_useJSThreads=1
const pause = new Float64Array(1 << 17);
const turn = new Int32Array(new SharedArrayBuffer(4));
const pairs = Array.from({ length: 60 }, () => {
  const prototype = JSON.parse("{}");
  return [prototype, Object.create(prototype)];
});

// Nothing polls between the signal and the reads.
function agrees(prototype, object, key, way, signal) {
  if (signal) {
    Atomics.store(turn, 0, signal);
    pause.reverse();
  }
  const isThere = prototype.member !== undefined;
  const isInherited =
    way === 0 ? object.member !== undefined : way === 1 ? object[key] !== undefined : "member" in object;
  return isInherited || !isThere;
}

const reader = new Thread(key => {
  return pairs.filter(([prototype, object], index) => {
    for (let i = 0; i < 100; i++) agrees(prototype, object, key, index % 3, 0);
    return !agrees(prototype, object, key, index % 3, index + 1);
  }).length;
}, "member");
pairs.forEach(([prototype], index) => {
  while (Atomics.load(turn, 0) <= index);
  prototype.member = index;
});
console.log("not inherited:", reader.join());
