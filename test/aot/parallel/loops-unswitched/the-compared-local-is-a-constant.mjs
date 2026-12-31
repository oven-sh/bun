// A loop compares a constant local with several texts. Only the arms that this rules out name the variables of the file.
function combine(x, y) {
  return x * y;
}
let offset = process.argv.length;

function first(list) {
  const mode = "sum";
  let total = 0;
  for (let i = 0; i < list.length; i++) {
    if (mode === "sum") total += list[i];
    else total -= offset;
    if (mode !== "double") total += 1;
    else total += offset;
  }
  return total;
}

function last(list) {
  let mode = "product";
  let total = 1;
  for (const item of list) {
    if (mode === "sum") total += offset;
    else if (mode === "difference") total -= offset;
    else total *= item;
  }
  return total;
}

function firstChosen(list) {
  const mode = "sum";
  let total = 0;
  for (const item of list) {
    total += mode === "sum" ? item : offset;
    total += mode !== "double" ? 1 : offset;
  }
  return total;
}

function lastChosen(list) {
  const mode = "product";
  let total = 1;
  for (const item of list) total = mode === "sum" ? offset : mode === "difference" ? -offset : total * item;
  return total;
}

function chain(list) {
  const mode = "sum";
  let total = 0;
  for (let i = 0; i < list.length; i++) {
    if (mode === "sum") total += list[i];
    else if (mode === "difference") total -= list[i];
    else total = combine(total, list[i]);
  }
  return total;
}

for (const fold of [first, last, firstChosen, lastChosen, chain]) console.log(fold([2, 3, 4]));
