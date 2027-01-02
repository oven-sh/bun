// sealed
// Objects of the build get shapes of their own and die. A store to a neighbor then makes the collector read them again.
const pairs = Array.from({ length: 20000 }, (_, n) => [
  { a: n, b: n, c: n },
  { a: n, b: n, c: n },
]).flat();
setTimeout(() => {
  for (let n = 0; n < pairs.length; n += 2) (delete pairs[n].a, (pairs[n] = undefined));
  // A large heap has the build collected too, and takes the place of those shapes.
  const bytes = Array.from({ length: 200000 }, () => new Uint8Array(1000).fill(15));
  for (let n = 1; n < pairs.length; n += 2) pairs[n].a = [n];
  for (let n = 0; n < bytes.length; n++) bytes[n] = new Uint8Array(1000);
  console.log(pairs.every((o, n) => !o || o.a[0] === n) ? "done" : "lost");
});
