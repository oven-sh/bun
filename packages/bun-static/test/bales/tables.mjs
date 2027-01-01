// tables.mjs <count> <megabytes> [grow | signal]
const [count, megabytes, action] = process.argv.slice(2);
const tableOf = megabytes => new Uint8Array(megabytes << 20).fill(1);
const tables = Array.from({ length: count }, () => tableOf(megabytes));
await new Promise(resolve => setTimeout(resolve, 2));
if (action === "grow") tables.push(tableOf(200));
if (action === "signal") (process.kill(process.pid, "SIGSEGV"), console.log(tables[0][5]));
globalThis.tables = tables;
process.exit(0);
