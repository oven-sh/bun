// Prints how often a WeakRef has given an object whose part in the engine was freed, or has lost one that the engine holds.

// Only the engine runs text that is not known until now and mentions bun:jsc.
const make = new Function(`/* bun:jsc */
  const held = [];
  return (id, isHeld) => (held[isHeld ? id : 0] = { id, process: ${process.pid} });
`)();

const [owners, references] = [new WeakMap(), []];
const isHeld = id => id % 7 === 1;
function add(id) {
  const owner = { inner: make(id, isHeld(id)) };
  // The target is in a cycle with one object of the engine, or only leads to others.
  owners.set(id % 3 ? owner.inner : make(id, isHeld(id)), owner);
  if (id % 2) owner.other = make(id, false);
  references.push(new WeakRef(owner));
}

const counts = { whole: 0, broken: 0, cleared: 0, lost: 0 };
function look(id) {
  const owner = references[id].deref();
  if (!owner) return isHeld(id) ? "lost" : "cleared";
  try {
    return owner.inner.id === id ? "whole" : "broken";
  } catch {
    return "broken";
  }
}
for (let turn = 0; turn < 400; turn++) {
  await new Promise(resolve => setTimeout(resolve, 1));
  for (let n = 0; n < 200; n++) add(references.length);
  for (let id = references.length - 1 - (turn % 200); id >= 0; id -= 499) counts[look(id)]++;
}
console.log(JSON.stringify(counts));
