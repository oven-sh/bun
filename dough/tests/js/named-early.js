const has = Object.prototype.hasOwnProperty;
function count(o) {
  let n = 0;
  for (const key in o) if (has.call(o, key)) n++;
  return n;
}
function declare() {
  return class Late {
    static #mark = 1;
    #own = 2;
    static has(o) {
      return #mark in o ? o.#mark : #own in o ? o.#own : 0;
    }
  };
}
let total = 0;
for (let i = 0; i < 20000; i++) total += count({ a: i, b: 2 });
const First = declare(), Second = declare();
for (let i = 0; i < 20000; i++) total += First.has(First) + First.has(Second) + Second.has(Second) + First.has(new First()) + Second.has(new First()) + First.has(count);
console.log(total, Object.getOwnPropertySymbols(First).length, Reflect.ownKeys(new First()).length);
