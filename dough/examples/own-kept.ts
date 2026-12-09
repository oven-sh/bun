"use dough";

const queue: Uint8Array[] = [];

function keep(packet: Own<Uint8Array>): void {
  queue.push(packet);
}

function post(packet: Uint8Array): void {
  queue.push(packet);
}

keep(new Uint8Array(3));
post(new Uint8Array(3));
