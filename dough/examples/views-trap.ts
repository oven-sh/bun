"use dough";
import "dough";

function last(items: string[]): string {
  return items[items.length - 1];
}

console.log(last(["a", "b"]));
console.log(last([]));
