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

  for (const line of target.split(/(?<=\n)/)) {
    let offset = base.indexOf(line, end);
    if (offset === -1) offset = base.indexOf(line);
    if (offset === -1) {
      inserted += line;
      continue;
    }
    if (offset !== end || inserted !== "") {
      writeStep();
      start = offset;
    }
    end = offset + line.length;
  }
  writeStep();
  return bytes;
}
