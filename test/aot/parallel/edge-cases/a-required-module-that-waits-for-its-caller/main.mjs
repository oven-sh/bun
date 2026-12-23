await import("./caller.mjs");
console.log("main");
const { required } = await import("./required.mjs");
console.log(required);
