"use dough";

class Queue {
  items: { n: int }[] = [{ n: 1 }];
}
const queue = new Queue();

async function add(): Promise<void> {
  await null;
  queue.items.push({ n: 2 });
}

async function first(): Promise<int> {
  const item = queue.items[0];
  await null;
  return item.n;
}

add();
first();
