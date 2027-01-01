// An inner loop asks an array-like value for its length first, reads it through a helper and may leave in its first turn.
function read(list: ArrayLike<number>, index: number): number {
  return index in list ? list[index]! : list.length;
}

function inner(list: ArrayLike<number>): number {
  let sum = 0;
  for (let turn = 0; turn < 3; turn++) {
    let index = 0;
    while (index < list.length + 1) {
      sum += read(list, index);
      if (list[index >> 1] === undefined) break;
      index++;
    }
  }
  return sum;
}

function innerInTry(list: ArrayLike<number>): number {
  let sum = 0;
  for (let turn = 0; turn < 3; turn++) {
    try {
      let index = 0;
      while (index < list.length + 1) {
        sum += read(list, index);
        if (list[index >> 1] === undefined) break;
        index++;
      }
    } finally {
      sum += 0.25;
    }
  }
  return sum;
}

function innerInCatch(list: ArrayLike<number>): number {
  let sum = 0;
  for (let turn = 0; turn < 3; turn++) {
    try {
      let index = 0;
      while (index < list.length + 1) {
        sum += read(list, index);
        if (list[index >> 1] === undefined) break;
        index++;
      }
    } catch {
      sum += 0.5;
    }
  }
  return sum;
}

const many = [new Int32Array(5), new Float64Array([0.5, 7]).subarray(1), [1, 2.5, 3], [], { length: 2, 0: 5, 1: 6 }];
for (const list of many) console.log(inner(list), innerInTry(list), innerInCatch(list));
console.log(inner(new Int32Array(5)), inner([1, 2.5, 3]));
console.log(innerInTry(new Int32Array(5)), innerInTry([1, 2.5, 3]));
console.log(innerInCatch(new Int32Array(5)), innerInCatch([1, 2.5, 3]));
