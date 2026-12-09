"use dough";

const queue: Uint8Array[] = [];

function post(packet: Own<Uint8Array>): void {
  queue.push(packet);
}

function send(): void {
  const packet = new Uint8Array(3);
  post(packet);
  packet[0] = 1;
}

send();
