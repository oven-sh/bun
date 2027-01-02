// A long list is made and dropped.
let list = [];
setTimeout(() => (list = new Array(4e6 * process.argv.length).fill({})), 1);
setTimeout(() => (list = [list.length]), 2);
setTimeout(() => (Bun.gc(true), console.log(list[0], process.memoryUsage().heapUsed < 2e7)), 3);
