// Only bound functions that are never called keep the first two sessions. Each leads to a long chain.
class Session {
  target = null;
  next = null;
  close() {}
}
let [only, current] = [new Session(), new Session()];
const app = { name: "app", closeOnly: only.close.bind(only), closeFirst: current.close.bind(current) };

let shared, references;
function chain() {
  let head = null;
  for (let n = 0; n < 10_000; n++) head = { next: head };
  return head;
}
function lengthOf(node) {
  let length = 0;
  for (; node; node = node.next) length++;
  return length;
}
function open(session, next) {
  session.next = next;
  return new WeakRef((session.target = { length: lengthOf(session) }) && session.target);
}
setImmediate(() => {
  references = [open(only, chain()), open(current, (shared = chain()))];
  [only, current] = [null, new Session()];
});
const items = [];
for (let round = 0; round < 8; round++) {
  await new Promise(resolve => setImmediate(resolve));
  for (let id = 0; id < 300_000; id++) items.push({ name: "n" + id });
  Bun.gc(true);
}
console.log(references.map(reference => reference.deref()?.length).join(), app.name, lengthOf(shared), items[5].name);
