const notes = [];
let silent = false;
const isEndless = false;
const flag = process.argv.length > 0;
const box = JSON.parse('{"limit":0,"name":"box"}');
function pick(wanted) {
  if (wanted < 0) return 0;
  return flag ? wanted : wanted - 1;
}
function note(text) {
  if (!silent) notes.push(text);
}
function* steps(limit) {
  for (let i = 0; i < limit; i++) yield i;
}
function consume() {
  let limit;
  if (flag) limit = 5;
  else limit = 4;
  note("limit " + limit);
  let sum = 0;
  let turns = 0;
  for (const value of steps(limit)) {
    sum += typeof value === "number" ? value : 1000;
    if (++turns > 12) break;
  }
  return sum + " in " + turns;
}
async function attempt() {
  try {
    return "gave " + String(await consume());
  } catch (error) {
    return "threw " + (error && error.message);
  }
}
for (let call = 0; call < 3; call++) {
  notes.length = 0;
  const answer = await attempt();
  console.log(answer + " | " + notes.join("; "));
}
