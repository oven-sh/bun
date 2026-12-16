export function packageOf(items: [name: string, size: number][], headerSize = 32): Buffer {
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(headerSize, 0);
  header.writeUInt16BE(0xda27, 2);
  header.write("CmnD\x01", 12, "latin1");
  const names = items.map(([name]) => Buffer.from(name + "\0", "latin1"));
  const entries = Buffer.alloc(4 + items.length * 8);
  entries.writeUInt32LE(items.length, 0);
  let at = entries.length;
  names.forEach((name, index) => {
    entries.writeUInt32LE(at, 4 + index * 8);
    at += name.length;
  });
  const bodies = items.map(([, size], index) => {
    const padding = (16 - (at % 16)) % 16;
    entries.writeUInt32LE(at + padding, 8 + index * 8);
    at += padding + size;
    return Buffer.alloc(padding + size, 0xaa);
  });
  return Buffer.concat([header, entries, ...names, ...bodies]);
}

/** The items of which --trim has left 16 bytes that say so (src/trim/icu_data.rs). Their names stay. */
export function removedItemsOf(dataPackage: Buffer): string[] {
  const contents = dataPackage.subarray(dataPackage.readUInt16LE(0));
  return Array.from({ length: contents.readUInt32LE(0) }, (_, index) => {
    const name = contents.readUInt32LE(4 + index * 8);
    const item = contents.readUInt32LE(8 + index * 8);
    const path = contents.toString("latin1", name, contents.indexOf(0, name));
    return { path, isRemoved: contents.toString("latin1", item, item + 13) === "BUNICUREMOVED" };
  }).flatMap(({ path, isRemoved }) => (isRemoved ? [path.slice(path.indexOf("/") + 1)] : []));
}
