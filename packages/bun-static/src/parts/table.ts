// Strings by their keys, which all threads read without a copy.

export interface Table {
  /** Each entry is its key, a tab, its value and a line break. */
  bytes: Uint8Array;
  /** An open table of hashes, and where their entries start and end. */
  index: Uint32Array;
}
const [TAB, BREAK] = Buffer.from("\t\n");
function hashOf(bytes: Uint8Array, at: number) {
  let hash = 0;
  while (bytes[at] !== TAB) hash = Math.imul(hash ^ bytes[at++], 0x01000193);
  return (hash ^ (hash >>> 15)) >>> 2;
}

export function tableOf(entries: string): Table {
  const bytes = Buffer.from(new SharedArrayBuffer(Buffer.byteLength(entries)));
  bytes.write(entries);
  const starts = [0];
  while (starts.at(-1)! < bytes.length) starts.push(bytes.indexOf(BREAK, starts.at(-1)) + 1 || bytes.length);
  const [size, index] = [2 * starts.length, new Uint32Array(new SharedArrayBuffer(24 * starts.length))];
  for (let n = 1; n < starts.length; n++) {
    const hash = hashOf(bytes, starts[n - 1]);
    let at = 3 * (hash % size);
    while (index[at + 2]) at = (at + 3) % index.length;
    [index[at], index[at + 1], index[at + 2]] = [hash, starts[n - 1], starts[n] - 1];
  }
  return { bytes, index };
}
/** What it lacks is "". */
export function readerOf({ bytes, index }: Table) {
  const text = Buffer.from(bytes.buffer);
  let scratch = Buffer.alloc(0);
  return (key: string) => {
    if (3 * key.length >= scratch.length) scratch = Buffer.alloc(6 * key.length + 1);
    scratch[scratch.write(key)] = TAB;
    const hash = hashOf(scratch, 0);
    for (let at = 3 * (hash % (index.length / 3)); index[at + 2]; at = (at + 3) % index.length) {
      const entry = index[at] === hash && text.toString("utf8", index[at + 1], index[at + 2]);
      if (entry && entry[key.length] === "\t" && entry.startsWith(key)) return entry.slice(key.length + 1);
    }
    return "";
  };
}
