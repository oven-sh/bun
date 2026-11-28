// chain of 1 ms timers; N fires
const N = +process.argv[2] || 100;
let n = 0;
function go() { setTimeout(() => { if (++n < N) go(); }, 1); }
go();
