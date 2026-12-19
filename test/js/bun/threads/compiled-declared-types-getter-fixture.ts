function opaque<T>(value: unknown): T {
  const box = JSON.parse("{}");
  box[process.argv.length] = value;
  return box[process.argv.length];
}

class Item {
  label: { text: string };
  count = 1;
  constructor(id: number) {
    this.label = { text: "t" + id };
  }
  get twice() {
    return this.count * 2;
  }
}

const holder = [new Item(0)];
function run() {
  // Often enough for the fields of the layout to leave their slots without a stop.
  for (let i = 0; i < 2000; i++) {
    holder[0] = new Item(i);
    holder[0].label = opaque("text");
    holder[0].count = 1;
    if (holder[0].twice !== 2) throw new Error("wrong count");
  }
}
for (const thread of [new Thread(run), new Thread(run)]) thread.join();
console.log(holder[0].label);
