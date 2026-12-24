// Each entry arrives as a handle. To find the dead ones takes a collection, and a look at those that are left.
async function timePerField(count, read) {
  const body = Array.from({ length: count }, (_, n) => "_" + n).join("&");
  const headers = { "content-type": "application/x-www-form-urlencoded" };
  const form = await new Response(body, { headers }).formData();
  Bun.gc(true);
  const start = process.cpuUsage();
  const found = read(form);
  // Only the sum is exact. The kernel divides it by ticks, and may give none of a few milliseconds to the user.
  const { user, system } = process.cpuUsage(start);
  return found === count && form.has("_0") ? (user + system) / count : NaN;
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
