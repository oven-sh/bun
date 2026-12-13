// The filler of padStart is a text that the build works out.
function hex(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, "X".toLowerCase());
  return s;
}
console.log(hex(new Uint8Array([1, 200, 3])));
