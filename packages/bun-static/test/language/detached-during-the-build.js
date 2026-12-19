const old = new ArrayBuffer(8),
  view = new Uint8Array(old),
  moved = old.transfer();
console.log(process.argv.length > 0, view.length, old.detached, moved.byteLength);
