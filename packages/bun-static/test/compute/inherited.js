const made = () => Array.from({ length: process.argv.length + 1 }, (x, n) => x ?? n).join();
console.log(made());
Object.prototype[1] = "inherited";
console.log(made());
