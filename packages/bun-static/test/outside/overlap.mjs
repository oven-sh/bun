const bytes = new Uint8Array(+process.argv[2]).fill(200, -2).fill(7, -1);
new Uint8ClampedArray(bytes.buffer).set(new Int8Array(bytes.buffer, 1));
console.log(bytes.subarray(-4).join());
