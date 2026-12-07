// The filler of padStart is a zero that the build turns into a text.
function hex(bytes, zero) {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, "" + zero);
  return s;
}
console.log(hex(new Uint8Array([1, 200, 3]), 0));
