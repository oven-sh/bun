import { measure, row, tasks, turns, work } from "./common.mjs";

class Queue {
  lock = new Lock();
  notEmpty = new Condition();
  notFull = new Condition();
  head = 0;
  tail = 0;
  size = 0;

  constructor(capacity) {
    this.capacity = capacity;
    this.items = new Array(capacity).fill(0);
  }

  send(item) {
    this.lock.hold(() => {
      while (this.size === this.capacity) this.notFull.wait(this.lock);
      this.items[this.tail] = item;
      if (++this.tail === this.capacity) this.tail = 0;
      this.size++;
      this.notEmpty.notify();
    });
  }

  receive() {
    return this.lock.hold(() => {
      while (this.size === 0) this.notEmpty.wait(this.lock);
      const item = this.items[this.head];
      if (++this.head === this.capacity) this.head = 0;
      this.size--;
      this.notFull.notify();
      return item;
    });
  }
}

// Even tasks send, odd ones receive.
function run(queueCount, capacity, steps) {
  const queues = Array.from({ length: queueCount }, () => new Queue(capacity));
  const body = task => {
    const queue = queues[(task >> 1) % queueCount];
    let sum = 0;
    if (task & 1) for (let i = 0; i < turns; i++) sum += work(queue.receive(), steps) & 7;
    else for (let i = 0; i < turns; i++) queue.send(work(i, steps));
    return sum;
  };
  measure(tasks, body, sum => sum);
}

if (row === "pairs") run(tasks >> 1, 128, 0);
if (row === "shared") run(1, 128, 0);
if (row === "work") run(1, 128, 500);
if (row === "short") run(1, 4, 0);
