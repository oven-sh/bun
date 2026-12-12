// A read out of a literal inside a literal evaluates the index of the outer one.
let count = 0;
console.log({ [[["key"]][(count++, 0)][0]]: 1 }, count);
console.log([[{ a: 5 }][(count++, 0)].a], count);
console.log(`${[[false]][(count++, 0)][0]}`, count);
