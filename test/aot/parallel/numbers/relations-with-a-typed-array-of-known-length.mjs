function readMappings(text, take, codes, most) {
  const data = new Int32Array([0, 0, 1, 0, 0]);
  let filled = 0,
    column = -1,
    line = 1,
    value = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code > most) continue;
    const digit = codes[code];
    if ((digit & 64) !== 0) {
      if (data[0] > column) {
        take(line, data[0], data[1]);
        column = data[0];
      }
      filled = 0;
      if (digit === 65) {
        line++;
        data[0] = 0;
        column = -1;
      }
    } else {
      value = digit & 1 ? -(digit >> 1) : digit >> 1;
      data[filled++] += value;
    }
  }
  return line + ":" + filled + ":" + data.join();
}
const codes = new Uint8Array(123);
for (let i = 0; i < 26; i++) codes[97 + i] = i;
codes[44] = 64;
codes[59] = 65;
const taken = [];
for (const text of ["cab,dd;e,,f", "", "zzzzzzzz,a;b", "\u{1F600}c,", "c;c;c"])
  console.log(readMappings(text, (...all) => taken.push(all.join()), codes, codes.length - 1));
console.log(taken.join(" "));
