// default, parts
// Each search goes back a lot, and the source is long.
const words = Array.from({ length: 200 * process.argv.length }, (_, n) => "w" + n);
const pattern = new RegExp(`(?:(?:.*?|a*|.{1,2}){2}.)*\\n|${words.join("|")}`, "y");
const start = process.cpuUsage().user;
for (let n = 0; n < 1000; n++) if (pattern.test("a".repeat(20) + n)) console.log("wrong");
if (process.cpuUsage().user - start > 1e6) console.log("slow");
console.log("done");
