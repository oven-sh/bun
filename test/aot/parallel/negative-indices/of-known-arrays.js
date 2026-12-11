// Arrays that the compiler knows are read and written on both sides of 0, as Myers' diff does with its diagonals.
function walk(most) {
  const numbers = [0];
  const fractions = [0.5];
  const paths = [{ steps: 0 }];
  let sum = 0;
  for (let distance = 1; distance <= most; distance++) {
    for (let k = -distance; k <= distance; k++) {
      numbers[k] = (numbers[k] ?? 0) + 1;
      fractions[k] = (fractions[k + 1] ?? 0) + 0.25;
      paths[k] = { steps: (paths[k]?.steps ?? 0) + 1 };
      sum += numbers[k] + fractions[k] + paths[k].steps;
    }
  }
  return [sum, numbers.length, numbers[-most], numbers[-most - 1], paths[-1].steps].join();
}
for (const most of [1, 5, 200]) console.log(walk(most));
export {};
