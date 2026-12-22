class Item {
  constructor(public price: number) {}
  get half() {
    return this.price / 2;
  }
}
interface Row {
  price: number;
  name?: string;
}
const said: unknown[] = [];
const parsed = (text: string) => JSON.parse(text) as Item;
const items: Item[] = [],
  byNumber = new Map<number, Item>(),
  all = new Set<Item>();
for (let i = 0; i < 20; i++) {
  const item = new Item(i);
  items.push(item);
  byNumber.set(i, item);
  all.add(item);
}
const rows: Row[] = [{ price: 1, name: "own" }];
class Store {
  kept: Item[] = [];
  add(item: Item) {
    this.kept.push(item);
  }
  sum() {
    let total = 0;
    for (const item of this.kept) total += item.price;
    return total;
  }
}
const store = new Store();
for (const item of items) store.add(item);
const add = (list: Iterable<Item>) => {
  let total = 0;
  for (const item of list) total += item.price;
  return total;
};
const addRows = (list: Row[]) => {
  let text = "";
  for (const row of list) text += row.price + (row.name ?? "-");
  return text;
};
const sumAll = () => {
  let total = 0;
  for (const item of items) total += item.price;
  for (const item of byNumber.values()) total += item.price;
  for (const [key, item] of byNumber) total += key + item.price;
  for (const item of all) total += item.price;
  return [total, store.sum(), add(items), add(byNumber.values()), add(all), addRows(rows)].join();
};
for (let round = 0; round < 3; round++) said.push(sumAll());
for (const text of ['{"price":100}', '{"name":"x","price":200}', '{"price":"30"}', '{"cost":4}', "{}"]) {
  const item = parsed(text);
  items.push(item);
  byNumber.set(byNumber.size, item);
  all.add(item);
  store.add(item);
  rows.push(item as unknown as Row);
  for (let round = 0; round < 3; round++) said.push(sumAll());
}
items.length = 0;
byNumber.clear();
for (let round = 0; round < 3; round++) said.push(sumAll());
try {
  items.push(null as any);
  sumAll();
} catch (error: any) {
  said.push(error.constructor.name);
}
console.log(said.join(" | "));
export {};
