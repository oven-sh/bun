// The constructor of generators has no name of its own: programs read it off a generator that they write. Text that is decoded at run time is unknown to the compiler.
const decoded = text => Buffer.from(text).toString();
const GeneratorFunction = (function* () {}).constructor;
console.log([...GeneratorFunction(decoded("yield 1; yield 2"))()].join());
