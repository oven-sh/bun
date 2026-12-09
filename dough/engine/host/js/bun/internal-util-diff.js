// From Bun's src/js/internal/util/diff by tools/port-node.ts
"use strict";
const { $isJSArray, $natives, $newMap } = require("internal/node-natives");
var { validateString } = require("internal/bun/validators"), diffNumbers = $natives.diffNumbers;
function validateInput(value, name) {
  if (!$isJSArray(value)) {
    validateString(value, name);
    return;
  }
  for (let i = 0;i < value.length; i++) {
    let each = value[i];
    if (typeof each !== "string")
      validateString(each, `${name}[${i}]`);
  }
}
var STEPS_PER_ITEM = 32;
function myersDiff(actual, expected) {
  let actualLength = actual.length, expectedLength = expected.length, previous = new Int32Array(1), previousLow = 1, trace = [previous], lowest = [previousLow], low = 0, high = 0, stepsLeft = STEPS_PER_ITEM * (actualLength + expectedLength + 1);
  search:
    while ((stepsLeft -= (high - low) / 2 + 1) >= 0) {
      let current = new Int32Array((high - low) / 2 + 1), nextLow = low - 1, nextHigh = high + 1, previousLength = previous.length, above = (low + 1 - previousLow) / 2, below = above > 0 ? previous[above - 1] : -1;
      for (let i = 0, diagonalIndex = low;diagonalIndex <= high; i++, above++, diagonalIndex += 2) {
        let next = above < previousLength ? previous[above] : -1, x = below < next ? next : below + 1;
        below = next;
        let y = x - diagonalIndex;
        if (x < actualLength && y < expectedLength && actual[x] === expected[y]) {
          stepsLeft += x;
          do
            x++, y++;
          while (x < actualLength && y < expectedLength && actual[x] === expected[y]);
          if ((stepsLeft -= x) < 0)
            break search;
        }
        if (current[i] = x, x === actualLength) {
          if (y === expectedLength)
            return backtrack(trace, lowest, actual, expected);
          nextHigh = diagonalIndex - 1;
          break;
        }
        if (y === expectedLength)
          nextLow = diagonalIndex + 1;
      }
      trace.push(current), lowest.push(low), previous = current, previousLow = low, low = nextLow, high = nextHigh;
    }
  return nativeDiff(actual, actualLength, expected, expectedLength);
}
function nativeDiff(actual, actualLength, expected, expectedLength) {
  let known = $newMap(), number = (items, length) => {
    let numbers = new Uint32Array(length);
    for (let i = 0;i < length; i++) {
      let item = items[i], id = known.get(item);
      if (id === void 0)
        known.set(item, id = known.size);
      numbers[i] = id;
    }
    return numbers;
  }, hunks = diffNumbers(number(actual, actualLength), number(expected, expectedLength)), result = [], y = 0;
  for (let i = 0;i < hunks.length; i += 4) {
    while (y < hunks[i + 2])
      result.push([0, expected[y++]]);
    for (let x = hunks[i];x < hunks[i + 1]; x++)
      result.push([1, actual[x]]);
    while (y < hunks[i + 3])
      result.push([-1, expected[y++]]);
  }
  while (y < expectedLength)
    result.push([0, expected[y++]]);
  return result;
}
function backtrack(trace, lowest, actual, expected) {
  let x = actual.length, y = expected.length, result = [];
  for (let diffLevel = trace.length - 1;diffLevel >= 0; diffLevel--) {
    let level = trace[diffLevel], low = lowest[diffLevel], index = (x - y + 1 - low) / 2;
    if (index === level.length || index > 0 && level[index - 1] >= level[index])
      index--;
    let previousX = level[index], previousY = previousX - (low + 2 * index);
    while (x > previousX && y > previousY)
      result.push([0, actual[x - 1]]), x--, y--;
    if (diffLevel > 0)
      if (x > previousX)
        result.push([1, actual[--x]]);
      else
        result.push([-1, expected[--y]]);
  }
  return result.reverse();
}
function diff(actual, expected) {
  if (actual === expected)
    return [];
  return validateInput(actual, "actual"), validateInput(expected, "expected"), myersDiff(actual, expected);
}
var in_default = { diff };
module.exports = in_default;
