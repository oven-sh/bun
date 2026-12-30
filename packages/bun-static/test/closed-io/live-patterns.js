// Prints how many times longer it takes to make a pattern if there are too many for the recent ones.
const sources = Array.from({ length: 1000 * process.argv.length }, (_, n) => "^/items/" + n + "/([a-z]+|\\d{2,4})$");
for (const source of sources) new RegExp(source, "i").test("");
const kept = sources.map(source => new RegExp(source));
function timeFor(count) {
  const start = performance.now();
  for (let n = 0; n < sources.length; n++) if (new RegExp(sources[n % count]).test("/items/")) throw new Error();
  return performance.now() - start;
}
let [few, many] = [Infinity, Infinity];
for (let round = 0; round < 50; round++)
  [few, many] = [Math.min(few, timeFor(10)), Math.min(many, timeFor(sources.length))];
if (kept.some(pattern => pattern.test("/items/1/a"))) console.log(many / few);
