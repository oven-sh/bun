// timer callback -> setImmediate -> re-arm the timer; N periods
const N = +process.argv[2] || 100;
let n = 0;
function go() { setTimeout(() => setImmediate(() => { if (++n < N) go(); }), 1); }
go();
