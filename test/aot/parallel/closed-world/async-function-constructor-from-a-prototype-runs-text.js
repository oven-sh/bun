// The constructor of async functions has no name of its own: programs read it above a function that they write. Text that is decoded at run time is unknown to the compiler.
const decoded = text => Buffer.from(text).toString();
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
new AsyncFunction("a", decoded("return await a + 1"))(1).then(value => console.log(value));
