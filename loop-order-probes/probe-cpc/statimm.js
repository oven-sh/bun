const fs = require("fs"); let n = 0; const N = +process.argv[2];
(function go() { fs.stat(__filename, () => setImmediate(() => { if (++n < N) go(); })); })();
