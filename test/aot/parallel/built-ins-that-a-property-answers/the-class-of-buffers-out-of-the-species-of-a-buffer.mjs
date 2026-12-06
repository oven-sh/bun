// As in Node.js, a Buffer has no species. Its class has.
const buffer = Buffer.alloc(1);
console.log(typeof buffer[Symbol.species], Symbol.species in buffer, buffer.constructor.from("hi").length);
