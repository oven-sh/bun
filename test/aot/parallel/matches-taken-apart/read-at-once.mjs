// A match that is read without a test whether there is one: by place, by name, through its groups, in loops, copies, generators and under handlers. Where nothing matches, the read throws what plain Bun throws. What is printed is what plain Bun prints.
// STATISTIC: RegExpMatchAllocationsElided >= 8
// STATISTIC: MatchGroupObjectsElided >= 4
const unseen = x => [x][JSON.parse("0")];
const log = [];
const say = (...parts) => log.push(parts.map(p => (typeof p === "string" ? JSON.stringify(p) : p && typeof p === "object" ? JSON.stringify(p) : String(p))).join(" "));
const date = /(?<year>\d{4})-(?<month>\d\d)(?:-(?<day>\d\d))?/;
const sticky = /(?<word>[a-z]+)\s*/y, all = /(\w)=(?<value>\w*)/g;
const ways = {
  name: text => { let n = 0; for (let i = 0; i < 3; i++) n += +date.exec(text).groups.year; return n; },
  place: text => { let n = 0; for (let i = 0; i < 3; i++) n += +date.exec(text)[2]; return n; },
  absent: text => { const out = []; for (let i = 0; i < 2; i++) out.push(date.exec(text).groups.day, date.exec(text).groups.nothing, date.exec(text)[3], date.exec(text)[9]); return out; },
  named: text => { let out = ""; for (let i = 0; i < 3; i++) { const m = date.exec(text); out += m.groups.year + "|" + m.groups.month + "|" + m.index; } return out; },
  taken: text => { let out = ""; for (let i = 0; i < 3; i++) { const { year, month, day = "none" } = date.exec(text).groups; out += year + month + day; } return out; },
  listed: text => { let out = ""; for (let i = 0; i < 3; i++) { const [whole, year] = date.exec(text); out += whole + year; } return out; },
  position: text => { let n = 0; for (let i = 0; i < 3; i++) n += date.exec(text).index + date.exec(text).length; return n; },
  literal: text => /(?<a>\w)-(?<b>\w)/.exec(text).groups.b + /(\w)-(\w)/.exec(text)[1],
  matched: text => { let out = ""; for (let i = 0; i < 3; i++) out += text.match(date).groups.month + text.match(date)[1]; return out; },
  sticky: text => { let out = ""; sticky.lastIndex = 0; for (let i = 0; i < 3; i++) out += sticky.exec(text).groups.word + sticky.lastIndex; return out; },
  global: text => { let out = ""; all.lastIndex = 0; for (let i = 0; i < 3; i++) out += all.exec(text)[1] + all.lastIndex; return out; },
  between: text => { let n = 0, seen = 0; for (let i = 0; i < 3; i++) { const m = date.exec(text); seen++; n += seen * +m[1]; } say("seen", seen); return n; },
  written: text => { let n = 0; for (let i = 0; i < 3; i++) { const m = date.exec(text); count.reads++; n += +m[1]; } return n; },
  called: text => { let out = ""; for (let i = 0; i < 3; i++) { const m = date.exec(text); say("between"); out += m[1]; } return out; },
  handled: text => { let out = ""; for (let i = 0; i < 3; i++) { try { out += date.exec(text).groups.year; } catch (error) { out += error.name; } finally { out += "."; } } return out; },
  kept: text => { const kept = []; for (let i = 0; i < 3; i++) { const m = date.exec(text); say(m.groups.year); kept.push(m); } return kept.map(m => m.length + Object.keys(m.groups).join()); },
  stepped: text => [...(function* () { for (let i = 0; i < 3; i++) yield date.exec(text).groups.month; })()],
  copied: text => { const year = t => date.exec(t).groups.year; let out = ""; for (let i = 0; i < 3; i++) out += year(text) + year(text + " 1999-01"); return out; },
  mapped: text => [text, text].map(t => +date.exec(t)[1]).concat([text].map(t => date.exec(t).groups.month)),
  same: text => { let n = 0; for (let i = 0; i < 3; i++) n += date.exec(text) === null ? 1 : date.exec(text).groups === date.exec(text).groups ? 2 : 3; return n; },
  indirect: text => { let out = ""; for (let i = 0; i < 3; i++) { const m = date.exec(text); const key = unseen("year"); out += m.groups[key] + m[unseen(1)]; } return out; },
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
const first = async text => { let out = ""; for (let i = 0; i < 3; i++) { await 0; out += date.exec(text).groups.year; } return out; };
for (const text of ["2026-12", "none"]) await first(text).then(value => say("async", value), error => say("async", error.name, error.message));
say(count.reads);
console.log(log.length);
console.log(log.join("\n"));
