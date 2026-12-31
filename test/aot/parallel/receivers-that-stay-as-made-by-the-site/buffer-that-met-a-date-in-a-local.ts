// A Buffer meets a Date at one parameter, and valueOf() parts them again. It is still a Buffer, whichever was made first.
function sum(input: any, isBytes: boolean, count: number) {
  if (!isBytes) return 0;
  const bytes: Uint8Array = input.valueOf();
  let total = 0;
  for (let i = 0; i < count; i++) {
    bytes[i] ^= 1;
    total += bytes.at(i)!;
  }
  return total;
}
console.log(sum(Buffer.from([1, 2, 3, 4]), true, JSON.parse("3")), sum(new Date(0), false, 3));
