"use dough";

class Outbox {
  private readonly queue: Uint8Array[] = [];

  post(packet: Own<Uint8Array>): void {
    this.queue.push(packet);
  }

  first(): View<Uint8Array> {
    return this.queue[0];
  }
}

function sum(bytes: Uint8Array): int {
  let total = 0;
  for (const b of bytes) total += b;
  return total;
}

const outbox = new Outbox();
const packet = new Uint8Array([1, 2, 3]);
console.log(sum(packet));
outbox.post(packet);
console.log(sum(outbox.first()));
