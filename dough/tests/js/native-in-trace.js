const names = s => s.split("\n").slice(1, 4).map(l => l.trim().split(" ")[1].replace(/^\/.*/, "")).join();
function inner(i) {
  try {
    if (i % 3000 === 6) new Map().get.call(1);
  } catch (e) {
    return names(e.stack);
  }
  return "";
}
function outer(i) {
  return inner(i);
}
let all = "";
for (let i = 0; i < 12000; i++) all += outer(i);
console.log(all);
