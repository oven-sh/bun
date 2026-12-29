// `length` is a name that the engine has an atom of before any program runs. A field of that name, the length of a list and the first own name of a list are found under one text that is joined at run time.
const o = { length: 3 };
const k = ["len", "gth"].join("");
console.log(o[k], [1, 2, 3][k], Object.getOwnPropertyNames([])[0] === k);
