// nested setImmediate; N hops
const N = +process.argv[2] || 100;
let n = 0;
function hop() { if (++n < N) setImmediate(hop); }
setImmediate(hop);
