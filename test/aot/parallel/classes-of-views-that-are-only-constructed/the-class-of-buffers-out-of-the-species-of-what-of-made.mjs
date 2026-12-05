// As in Node.js, a Buffer has no species. Its class has.
const buffer = Buffer.of(104);
console.log(typeof buffer[Symbol.species], buffer.constructor[Symbol.species].from("hi").length);
