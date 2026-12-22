// A match that is read without a test whether there is one: by place, by name, through its groups, in loops, copies, generators and under handlers. Where nothing matches, the read throws what plain Bun throws. What is printed is what plain Bun prints.
// STATISTIC: RegExpMatchAllocationsElided >= 20
// STATISTIC: MatchGroupObjectsElided >= 10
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
const other = /(?<year>\d{4})-(?<month>\d\d)(?:-(?<day>\d\d))?/;
const sticky = /(?<word>[a-z]+)\s*/y,
  all = /(\w)=(?<value>\w*)/g;
const ways = {
  name: given => {
    const text = String(given);
    let n = 0;
    for (let i = 0; i < turns; i++) n += +date.exec(text).groups.year;
    return n;
  },
  place: given => {
    const text = String(given);
    let n = 0;
    for (let i = 0; i < turns; i++) n += +date.exec(text)[2];
    return n;
  },
  absent: given => {
    const text = String(given);
    const out = [];
    for (let i = 0; i < turns; i++)
      out.push(date.exec(text).groups.day, date.exec(text).groups.nothing, date.exec(text)[3], date.exec(text)[9]);
    return out;
  },
  named: given => {
    const text = String(given);
    let out = "";
    for (let i = 0; i < turns; i++) {
      const m = date.exec(text);
      out += m.groups.year + "|" + m.groups.month + "|" + m.index;
    }
    return out;
  },
  taken: given => {
    const text = String(given);
    let out = "";
    for (let i = 0; i < turns; i++) {
      const { year, month, day = "none" } = date.exec(text).groups;
      out += year + month + day;
    }
    return out;
  },
  listed: given => {
    const text = String(given);
    let out = "";
    for (let i = 0; i < turns; i++) {
      const [whole, year] = other.exec(text);
      out += whole + year;
    }
    return out;
  },
  position: given => {
    const text = String(given);
    let n = 0;
    for (let i = 0; i < turns; i++) n += date.exec(text).index + date.exec(text).length;
    return n;
  },
  literal: given => {
    const text = String(given);
    return /(?<a>\w)-(?<b>\w)/.exec(text).groups.b + /(\w)-(\w)/.exec(text)[1];
  },
  matched: given => {
    const text = String(given);
    let out = "";
    for (let i = 0; i < turns; i++) out += text.match(other).groups.month + text.match(other)[1];
    return out;
  },
  sticky: given => {
    const text = String(given);
    let out = "";
    sticky.lastIndex = 0;
    for (let i = 0; i < turns; i++) out += sticky.exec(text).groups.word + sticky.lastIndex;
    return out;
  },
  global: given => {
    const text = String(given);
    let out = "";
    all.lastIndex = 0;
    for (let i = 0; i < turns; i++) out += all.exec(text)[1] + all.lastIndex;
    return out;
  },
  between: given => {
    const text = String(given);
    let n = 0,
      seen = 0;
    for (let i = 0; i < turns; i++) {
      const m = date.exec(text);
      seen++;
      n += seen * +m[1];
    }
    say("seen", seen);
    return n;
  },
  written: given => {
    const text = String(given);
    let n = 0;
    for (let i = 0; i < turns; i++) {
      const m = date.exec(text);
      count.reads++;
      n += +m[1];
    }
    return n;
  },
  called: given => {
    const text = String(given);
    let out = "";
    for (let i = 0; i < turns; i++) {
      const m = date.exec(text);
      say("between");
      out += m[1];
    }
    return out;
  },
  handled: given => {
    const text = String(given);
    let out = "";
    for (let i = 0; i < turns; i++) {
      try {
        out += date.exec(text).groups.year;
      } catch (error) {
        out += error.name;
      } finally {
        out += ".";
      }
    }
    return out;
  },
  kept: given => {
    const text = String(given);
    const kept = [];
    for (let i = 0; i < turns; i++) {
      const m = other.exec(text);
      say(m.groups.year);
      kept.push(m);
    }
    return kept.map(m => m.length + Object.keys(m.groups).join());
  },
  stepped: given => {
    const text = String(given);
    return [
      ...(function* () {
        for (let i = 0; i < turns; i++) yield date.exec(text).groups.month;
      })(),
    ];
  },
  copied: given => {
    const text = String(given);
    const year = t => date.exec(t).groups.year;
    let out = "";
    for (let i = 0; i < turns; i++) out += year(text) + year(text + " 1999-01");
    return out;
  },
  mapped: given => {
    const text = String(given);
    return [text, text].map(t => +date.exec(t)[1]).concat([text].map(t => date.exec(t).groups.month));
  },
  same: given => {
    const text = String(given);
    let n = 0;
    for (let i = 0; i < turns; i++)
      n += date.exec(text) === null ? 1 : date.exec(text).groups === date.exec(text).groups ? 2 : 3;
    return n;
  },
};
const count = { reads: 0 };
for (const text of unseen(["2026-12-14", "on 1999-01 or", "ab cd ef", "a=1 b=2 c=", "x-y", "", "日2026-12日"])) {
  for (const [name, way] of Object.entries(ways)) {
    for (let turn = 0; turn < 3; turn++) {
      try {
        say(name, way(text));
      } catch (error) {
        say(name, error.name, error.message);
      }
    }
  }
}
const first = async text => {
  let out = "";
  for (let i = 0; i < turns; i++) {
    await 0;
    out += date.exec(text).groups.year;
  }
  return out;
};
for (const text of ["2026-12", "none"])
  await first(text).then(
    value => say("async", value),
    error => say("async", error.name, error.message),
  );
say(count.reads);
console.log(log.length);
console.log(log.join("\n"));
