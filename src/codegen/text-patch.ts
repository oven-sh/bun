// A step takes about five bytes.
const shortestCopy = 6;

function findLongestMatch(base: string, target: string, position: number) {
  const prefix = target.slice(position, position + shortestCopy);
  let longest = { offset: 0, length: 0 };
  for (let offset = base.indexOf(prefix); offset !== -1; offset = base.indexOf(prefix, offset + 1)) {
    let length = prefix.length;
    while (offset + length < base.length && base[offset + length] === target[position + length]) length++;
    if (length > longest.length) longest = { offset, length };
  }
  return longest;
}

/**
 * How to make `target` out of `base`, both ASCII. applyTextPatch() in InternalModuleRegistry.cpp reads it. Each step is three varints and
 * some bytes: the offset and the length of a part of `base`, then the length of a text that follows that part, and the text.
 */
export function encodeTextPatch(base: string, target: string): number[] {
  const bytes: number[] = [];
  const writeVarint = (value: number) => {
    for (; value >= 0x80; value >>>= 7) bytes.push((value & 0x7f) | 0x80);
    bytes.push(value);
  };

  let start = 0;
  let end = 0;
  let inserted = "";
  const writeStep = () => {
    writeVarint(start);
    writeVarint(end - start);
    writeVarint(inserted.length);
    for (let i = 0; i < inserted.length; i++) bytes.push(inserted.charCodeAt(i));
    inserted = "";
  };

  for (let position = 0; position < target.length;) {
    const { offset, length } = findLongestMatch(base, target, position);
    if (length < shortestCopy) {
      inserted += target[position++];
      continue;
    }
    if (position) writeStep();
    start = offset;
    end = offset + length;
    position += length;
  }
  writeStep();
  return bytes;
}
