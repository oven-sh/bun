// What is native in Bun leaves the last match of the program alone.
const date = new Date(1.6e12 + process.argv.length);
for (const f of [
  () => date.getFullYear(),
  () => date.setMonth(1),
  () => `${date}`,
  () => +new Date(1900, 1, 1),
  () => date.toLocaleString(),
  () => date.toLocaleDateString("de", { month: "long" }),
  () => date.toLocaleTimeString("de", { hour12: true }),
  () => new Intl.RelativeTimeFormat("en").format(2, "days"),
  () => new Headers({ "x-new": "a" }).get("X-New"),
]) {
  /(y+)/.test("yyyy-MM");
  console.log(f(), RegExp.$1);
}
