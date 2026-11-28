// thread-pool callback that queues nothing; N round trips
const fs = require("fs");
const N = +process.argv[2] || 100;
let n = 0;
function go() { fs.stat(".", () => { if (++n < N) go(); }); }
go();
