// inferred, inferred check
const row = '{"1":2,"4000000":[{}],"a":"b","__proto__":{"c":[null,1.5]}}';
const around = (depth, text) => '[{"k":'.repeat(depth) + text + ',"l":[]},7]'.repeat(depth);
const rows = (text, count) => "[" + (text + ",").repeat(count) + "0]";
for (const depth of [0, 7, 8, 9, 500])
  for (const count of [0, 1, 9000]) {
    const text = around(depth, rows(row, count));
    if (JSON.stringify(await new Response(text).json()) !== text) console.log("differs", depth, count);
  }
function timeOf(value) {
  const start = process.cpuUsage().user;
  JSON.stringify(value);
  return process.cpuUsage().user - start;
}
for (const text of [rows('{"a":1}', 2e6), around(20, rows('{"a":1}', 5e5)), rows('{"1":1}', 5e5)]) {
  const time = timeOf(await new Response(text).json());
  // Most of the time of a check is that of its collections, of which a call may happen to get few.
  const isSlow = () => time > 3 * timeOf(JSON.parse(text)) + 1e5;
  if (isSlow() && isSlow() && isSlow()) console.log("slow", text.slice(0, 9));
}
const form = new FormData();
form.append("a", "b");
form.append("c", new File(["d"], "e"));
const [first, second] = await new Response(form).formData();
console.log(first.join() + second[1].name + (await second[1].text()) === "a,bed" ? "done" : "another form");
