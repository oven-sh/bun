const bytes: any = Bun.allocUnsafe(3);
bytes.fill(0);
console.log(bytes.setFromHex("0102").written, bytes.setFromBase64("Aw==").written);
console.log(bytes.toHex(), bytes.toBase64());
