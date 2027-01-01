const anything = JSON.parse("{}");
function opaque<T>(value: unknown): T {
  const box = JSON.parse("{}");
  box[process.argv.length] = anything.last = value;
  return box[process.argv.length];
}

interface Item {
  count: number;
  label: { count: number; text: string };
}
function Item(this: Item, count: number) {
  this.count = count;
  this.label = { count, text: "t" + count };
}

const counts = opaque<number[]>([1]);
function make() {
  const item: Item = new (Item as any)(counts[0] - 1);
  return { item, untyped: opaque<any>(item) };
}

const holder = Array.from({ length: 1 }, make);
function run() {
  // Often enough for the fields of the layout to leave their slots without a stop.
  for (let i = 0; i < 2000; i++) {
    holder[0] = make();
    holder[0].item.label = { count: i, text: "t" + i };
    holder[0].untyped[opaque<string>("label")] = "text";
  }
}
for (const thread of [new Thread(run), new Thread(run)]) thread.join();
console.log(holder[0].item.label);
