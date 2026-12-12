// A loop up to the length of a string asks once whether its view has room, and still stores nothing outside a view that is too short.
// STATISTIC: LoopBoundsClampedToTypedArrays >= 1
function copy(text, bytes) {
  for (let j = 0; j < text.length; j++) bytes[j] = text.charCodeAt(j);
}
for (let n = 0; n < 20; n++) {
  const bytes = new Uint8Array(40);
  copy("ab".repeat(n), bytes.subarray(0, 19));
  console.log(bytes.join());
}
