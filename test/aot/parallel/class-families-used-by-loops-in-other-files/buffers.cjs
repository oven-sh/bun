class Buffer {
  constructor(data) {
    this.data = data;
    this.position = 0;
  }
  left() {
    return this.data.length - this.position;
  }
}
class TextBuffer extends Buffer {
  takeNumber() {
    return this.data.charCodeAt(this.position++);
  }
}
class ByteBuffer extends Buffer {
  takeNumber() {
    return this.data[this.position++];
  }
}
class DoubledBuffer extends Buffer {
  takeNumber() {
    return this.data[this.position++] * 2;
  }
}
class ReversedBuffer extends Buffer {
  takeNumber() {
    return this.data[this.data.length - ++this.position];
  }
}
const kinds = { buffer: Buffer, text: TextBuffer, bytes: ByteBuffer, doubled: DoubledBuffer, reversed: ReversedBuffer };
exports.makeBuffer = (kind, data) => new kinds[kind](data);
