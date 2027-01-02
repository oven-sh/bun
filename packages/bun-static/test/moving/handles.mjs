// Each entry arrives as a handle. To find the dead ones takes a collection, and a look at those that are left.
async function timePerField(count, read) {
  const body = Array.from({ length: count }, (_, n) => "_" + n).join("&");
  const headers = { "content-type": "application/x-www-form-urlencoded" };
  const form = await new Response(body, { headers }).formData();
  Bun.gc(true);
  const start = cpuTime();
  const found = read(form);
  return found === count && form.has("_0") ? (cpuTime() - start) / count : NaN;
}
// The kernel divides the sum by its ticks, so either part may stand still for some milliseconds.
function cpuTime() {
  const { user, system } = process.cpuUsage();
  return user + system;
}
function visit(form) {
  let count = 0;
  for (const [name] of form) if (name) count++;
  return count;
}
for (const read of [visit, form => Object.keys(Object.fromEntries(form)).length]) {
  const [few, many] = [await timePerField(2e4, read), await timePerField(2e6, read)];
  if (!(many < 8 * few)) console.log(read.name, many / few);
}
console.log("done");
