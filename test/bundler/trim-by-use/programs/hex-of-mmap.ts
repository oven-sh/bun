const path = `${process.cwd()}/mapped.bin`;
await Bun.write(path, "Hello");
const bytes: any = Bun.mmap(path);
console.log(bytes.toHex(), bytes.toBase64());
