// A node that has left the queue leads to all later ones.
import { readFileSync } from "node:fs";

class Item {
  next = null;
  constructor(id) {
    this.id = id;
    this.name = "n" + id;
    this.scores = [id, id + 1, id + 2, id + 3];
  }
}
class Queue {
  head = null;
  tail = null;
  size = 0;
  step(id) {
    const item = new Item(id);
    if (this.tail) this.tail.next = item;
    else this.head = item;
    this.tail = item;
    if (this.size < 1000) this.size++;
    else this.head = this.head.next;
    return item;
  }
}
const make = () => new Queue();
const notes = [];
function note(...parts) {
  notes.push(JSON.stringify(parts));
}
let serial = 100;
function drive(q, count) {
  let total = 0;
  for (let i = 0; i < count; i++) {
    const e = q.step(serial++);
    total += e.name.length + e.scores[i & 3];
  }
  return total;
}
function main(count) {
  const q = make();
  let total = 0;
  for (let k = 0; k < count / 1000; k++) {
    total += drive(q, 1000);
    if (k === 1) {
      const e = q.step(k);
      note(e.name);
      note(e.id);
    }
  }
  console.log(total);
  console.log(parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10);
}
main(Number(process.argv[2]));
