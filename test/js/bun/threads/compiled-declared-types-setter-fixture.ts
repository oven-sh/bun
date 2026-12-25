const word = new Int32Array(new SharedArrayBuffer(1024));
const anything = JSON.parse("{}");

function opaque<T>(value: unknown): T {
  const box = JSON.parse("{}");
  box[process.argv.length] = anything.last = value;
  return box[process.argv.length];
}

class Leaf {
  weight = 7;
}
const leaf = opaque<Leaf>(new Leaf());
class Base {
  get leaf(): Leaf {
    return leaf;
  }
  set leaf(_: Leaf) {
    Atomics.add(word, 64, 1);
  }
}
class Item extends Base {
  // @ts-expect-error
  leaf: Leaf = leaf;
}

const [key, ofOtherType] = JSON.parse(`["leaf", {}]`);
const box: { item: Item } = opaque({ item: new Item() });
const storer = new Thread(() => {
  Atomics.store(word, 0, 1);
  while (!Atomics.load(word, 32)) {
    const item: any = box.item;
    for (let i = 0; i < 8; i++) item[key] = leaf;
  }
});
while (!Atomics.load(word, 0));
// The first moves stop the other thread.
for (let round = 0, end = performance.now() + 300; round < 2000 || performance.now() < end; round++) {
  const item: any = (box.item = new Item());
  for (let i = round % 200; i > 0; i--) Atomics.load(word, 128);
  item[key] = ofOtherType;
}
Atomics.store(word, 32, 1);
storer.join();
console.log(word[64], "calls of the setter");
