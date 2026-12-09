// Their cells come straight from a free list, of which a build with GC validation is not told.
for (const value of [1.5, "text", 5n, 6n, 7n]) {
  let sum = value;
  for (let i = 0; i < 3; i++) sum += value;
  console.log(sum);
}
