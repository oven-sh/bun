// default, open, parts
const count = 200000 * process.argv.length;
const record = {};
for (let n = 0; n < count; n++) record["k" + n] = n;
for (let n = 1; n < count; n++) delete record["k" + n];
for (let n = 0; n < count; n++) if (JSON.stringify([record]) !== '[{"k0":0}]') throw new Error("differs");
console.log("done");
