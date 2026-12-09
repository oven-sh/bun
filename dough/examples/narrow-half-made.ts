"use dough";
import "dough";

const all: Item[] = [];

function load(): string {
  throw new Error("no");
}

class Item {
  name: string;
  constructor() {
    all.push(this);
    this.name = load();
  }
}

try {
  new Item();
} catch {}
console.log(all[0].name.length);
