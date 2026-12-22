function each(k) {
  const ints = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
    fractions = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5, 9.5, 10.5, 11.5, 12.5, 13.5, 14.5, 15.5, 16.5],
    texts = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p", "q"],
    mixed = [1, "b", 2.5, null, undefined, true, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, -0];
  for (let i = k; i < k + 2; i++) {
    ints[i] = 0.5;
    fractions[i] = "x";
    texts[i] = 3;
    mixed[i] = {};
  }
  return JSON.stringify([ints, fractions, texts, mixed]) + Object.is(mixed[16], -0);
}
console.log(each(2));
console.log(each(2));
