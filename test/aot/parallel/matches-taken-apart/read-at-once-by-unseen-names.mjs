// A match that is read without a test whether there is one, by names and places that only the run knows. What is printed is what plain Bun prints.
const unseen = x => [x][JSON.parse("0")];
const log = [];
const turns = unseen(3);
const say = (...parts) =>
  log.push(
    parts
      .map(p =>
        typeof p === "string" ? JSON.stringify(p) : p && typeof p === "object" ? JSON.stringify(p) : String(p),
      )
      .join(" "),
  );
const date = /(?<year>\d{4})-(?<month>\d\d)(?:-(?<day>\d\d))?/;
const ways = {
  indirect: given => {
    const text = String(given);
    let out = "";
    for (let i = 0; i < turns; i++) {
      const m = date.exec(text);
      const key = unseen("year");
      out += m.groups[key] + m[unseen(1)];
    }
    return out;
  },
};
for (const text of unseen(["2026-12-14", "on 1999-01 or", "", "x"])) {
  for (let turn = 0; turn < 3; turn++) {
    try {
      say(ways.indirect(text));
    } catch (error) {
      say(error.name, error.message);
    }
  }
}
console.log(log.length);
console.log(log.join("\n"));
