// N sequential fs.promises.readFile calls; no setImmediate, no timers
const fs = require("fs");
const N = +process.argv[2] || 200;
(async () => { for (let i = 0; i < N; i++) await fs.promises.readFile(__filename); })();
