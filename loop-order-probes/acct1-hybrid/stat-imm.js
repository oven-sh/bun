// thread-pool callback -> setImmediate -> next fs.stat; N round trips
const fs = require("fs");
const N = +process.argv[2] || 100;
let n = 0;
function go() { fs.stat(".", () => { setImmediate(() => { if (++n < N) go(); }); }); }
go();
