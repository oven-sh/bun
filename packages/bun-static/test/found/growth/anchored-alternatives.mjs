// default, open, parts
const pattern = new RegExp("^x" + process.argv.length + "|^y");
const text = "a".repeat(3e7);
for (let n = 0; n < 2e5; n++) if (pattern.test(text.slice(n))) throw new Error("matches");
const loose = new RegExp("x" + process.argv.length + "|y");
for (let n = 65536; n < 90000; n++) if ((text.slice(0, n) + "ya").search(loose) !== n) throw new Error("misses " + n);
console.log("done");
