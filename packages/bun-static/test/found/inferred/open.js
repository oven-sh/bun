const [frozen, sealed, closed, list] = [
  Object.freeze({ a: 1 }),
  Object.seal({ b: 1 }),
  Object.preventExtensions({ c: 1 }),
  Object.freeze([1]),
];

const zero = process.argv.length - 2;
console.log(Object.isFrozen(frozen), Object.isSealed(sealed), Reflect.isExtensible(closed), Object.isFrozen(list));

const unknown = value => Object.setPrototypeOf({ value }, null).value;

// The guess that the sums are numbers fails, with an operand that only the other copy of the function releases.
function sum(total, step) {
  let product = 0;
  for (let n = 0; n < 4; n++) {
    if (product === Infinity) continue;
    product *= [1, -2, 3, 400, 5, 6][step ? total : product];
    product *= total += total += product ? product : step;
  }
  return product;
}
for (const start of [7, 0.5])
  for (const step of unknown([1, "4" + zero, 0.5, [2], "x" + zero])) console.log(sum(start, step));

// The subject of a long switch over strings is guessed to be a number.
function classify(subject, total) {
  // prettier-ignore
  switch (subject) {
    case "a": case "b": case "c": case "d": case "e": total = 1; break;
    case "f": case "g": case "h": case "i": case "j": total = 2;
  }
  for (let n = 0; n < 3; n++) total = total + (subject += n);
  return total;
}
for (const subject of [1, "c", "j", null]) console.log(classify(unknown(subject), unknown(0)));
