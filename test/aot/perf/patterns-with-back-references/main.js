// <patterns, as JSON> <name> <length>: the patterns come from the command line, as the build compiles every pattern that it can tell.
const patterns = JSON.parse(process.argv[2] ?? "{}");
const which = process.argv[3] ?? "";
const length = Number(process.argv[4] ?? "20");
const texts = {
  words: n => Array.from({ length: n }, (_, i) => "w" + ((i * 7919) % 9973).toString(36).padStart(3, "0")).join(" "),
  tags: n => Array.from({ length: n }, (_, i) => `<t${i} a="${i}">text ${i}`).join(" ") + "</none>",
  letters: n => "a".repeat(n) + "#!",
  pairs: n => "wa wb ".repeat(n / 4) + "#!",
};

function run(name) {
  const [pattern, flags, text] = patterns[name];
  return texts[text](length).replace(new RegExp(pattern, flags), "[$1]");
}
if (which) console.log(which, run(which).length);
else for (const name in patterns) console.log(name, run(name));
