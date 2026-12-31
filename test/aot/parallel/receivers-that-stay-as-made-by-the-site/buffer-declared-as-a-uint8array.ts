// A Buffer that nobody changes passes the test for the declared Uint8Array, and is not as that class makes its instances.
function sum(count: number) {
  const bytes: Uint8Array = Buffer.from([5, 6, count]);
  let total = 0;
  for (let i = 0; i < count; i++) {
    bytes[i] ^= 1;
    total += bytes.at(i)!;
  }
  return total;
}
console.log(sum(3), sum(JSON.parse("2")));
