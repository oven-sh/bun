// Once node:perf_hooks is loaded, the printer shows the members of Node.js, which no code here names.
import "node:perf_hooks";
console.log(Bun.inspect(performance).replace(/-?\d[\d.e-]*/g, "a number"));
