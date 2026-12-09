"use dough";

class Reader {
  buffer = new Uint8Array(16);
  onData: () => void = () => {};
  grow(): void {
    this.buffer = new Uint8Array(this.buffer.length * 2);
  }
  read(): u8 {
    const chunk = this.buffer.subarray(0, 4);
    this.onData();
    return chunk[0];
  }
}

const reader = new Reader();
reader.onData = () => reader.grow();
console.log(reader.read());
