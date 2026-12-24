// A change that cannot reach static code must not keep the next one from doing so.
const run = text => require("node:vm").runInThisContext(text + ";0");
console.log(typeof require("node:net").connect);
run("process.env.MARK = 'set'");
run(process.argv[2]);
run("delete process.env.MARK");
console.log(process.env.MARK);
for (let n = 0; n < 4; n++) console.log(run("process.env.MARK = " + n), process.env.MARK);
console.log(/^class/.test(class {}), new Set([1]).union(new Set([2])).size, new Map().getOrInsert(1, 2));
console.log(process.env.MARK.trim());
