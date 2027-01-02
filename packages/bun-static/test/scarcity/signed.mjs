const packed = Bun.gzipSync(Buffer.alloc(1e6 * process.argv.length, "text"));
console.log(Bun.gunzipSync(Buffer.concat([packed, Buffer.from("\0signature")])).length);
