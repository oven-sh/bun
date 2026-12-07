"use strict";
let seed = 1130248;
console.log("seed", seed);
const random = limit => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0), (seed >>> 8) % limit);
const tagged = () => ({ tag: 7 });
const descriptor = { value: 1 };
const literal = new Function("return [1, 2, 3, 4, 5, 6, 7]");
const makers = [
  () => [tagged(), tagged(), tagged()],
  () => new Array(7).fill(tagged()),
  literal,
  () => [1, 2, 3],
  () => [1.5, 2.5],
  () => [],
  () => Array.from({ length: 40 }, tagged),
  () => JSON.parse('[1,2,{"tag":7}]'),
  () => [tagged(), tagged()].map(value => value),
  () => [...[tagged(), tagged(), tagged()]],
];
const changes = [
  array => array.push(tagged()),
  array => array.pop(),
  array => array.shift(),
  array => array.unshift(tagged()),
  array => {
    const length = array.length;
    array.length = 1e6;
    array.length = length;
  },
  array => {
    array.length = 0;
  },
  array => {
    array[array.length + 3] = tagged();
  },
  array => {
    const length = array.length;
    array[200000] = tagged();
    array.length = length;
  },
  array => Object.freeze(array),
  array => Reflect.defineProperty(array, "x", descriptor),
  array => {
    array.p = tagged();
  },
  array => {
    delete array.p;
  },
  array => array.splice(1, 2),
  array => array.splice(1, 0, tagged(), tagged()),
  array => array.reverse(),
  array => {
    array[0] = 0.5;
  },
  array => {
    array[0] = 1;
  },
  array => {
    array[0] = tagged();
  },
  array => Object.create(array),
  array => array.fill(tagged()),
  array => array.sort(() => 1),
  array => {
    delete array[1];
  },
  array => array.copyWithin(0, 1),
  array => Object.seal(array),
  array => Object.preventExtensions(array),
  array => {
    for (let i = 0; i < 70; i++) array.push(tagged());
    for (let i = 0; i < 60; i++) array.shift();
  },
  array => {
    for (let i = 0; i < 70; i++) array.unshift(tagged());
    array.length = 5;
  },
];
const arrays = [];
for (let i = 0; i < 16; i++) arrays[i] = makers[random(makers.length)]();
let wrong = 0;
for (let round = 0; round < 1000; round++) {
  for (let k = 0; k < 200; k++) {
    const i = random(16);
    if (!random(6) || arrays[i].length > 300) arrays[i] = makers[random(makers.length)]();
    for (let j = random(4); j >= 0; j--) {
      try {
        changes[random(changes.length)](arrays[i]);
      } catch {}
    }
    const read = arrays[random(16)];
    for (let j = Math.min(read.length, 50); j--;) {
      const value = read[j];
      if (typeof value === "object" && value.tag !== 7) wrong++;
    }
  }
}
console.log("wrong", wrong);
