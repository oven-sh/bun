import { inspect } from "node:util";

function inParallel<T>(work: (index: number) => T): T[] {
  const gate = { waiting: 4 };
  const threads = [0, 1, 2, 3].map(
    index =>
      new Thread(() => {
        if (Atomics.sub(gate, "waiting", 1) === 1) Atomics.notify(gate, "waiting");
        for (let waiting = 0; (waiting = Atomics.load(gate, "waiting"));) Atomics.wait(gate, "waiting", waiting);
        return work(index);
      }),
  );
  return threads.map(thread => thread.join());
}

// Returns the results that differ from what the main thread gets while it is alone.
function wrongResults(iterations: number, compute: (index: number) => unknown): string[] {
  const seen = inParallel(index => {
    const results = new Set<string>();
    for (let i = 0; i < iterations; i++) results.add(JSON.stringify(compute(index)));
    return [...results];
  });
  return seen.flatMap((results, index) => results.filter(result => result !== JSON.stringify(compute(index))));
}

const subjects = ["a@b c@d", "--- user@host, someone@example", "ああ x@yy xx@y xxx@yyy", "   long_name@h"];
const address = /(\w+)@(\w+)/;
const addresses = /(?<user>\w+)@(?<host>\w+)/g;
const words = /\w+/g;
const madeAtRunTime = new RegExp(`(\\w{1,${process.argv.length + 20}})@`, "g");
const noon = Date.UTC(2020, 0, 1, 12);

const cases: Record<string, () => unknown> = {
  "RegExp": () =>
    wrongResults(300, index => {
      const subject = subjects[index]!;
      return [
        address.exec(subject),
        RegExp.$2,
        /@(\w)/.test(subject) && RegExp.$1,
        subject.replace(addresses, "$<host>!$<user>"),
        subject.replace(words, word => word.toUpperCase()),
        subject.replaceAll(words, "_"),
        words[Symbol.replace](subject, "[$&]"),
        subject.match(words),
        Array.from(subject.matchAll(addresses), match => match.groups),
        subject.split(words),
        subject.search(addresses),
        subject.replace(madeAtRunTime, "$1 at "),
      ];
    }),

  "URLPattern": () => {
    const pattern = new URLPattern({ pathname: "/:kind(\\w+)/:id(\\d+)" });
    return wrongResults(100, index => pattern.exec({ pathname: `/${"k".repeat(index + 1)}/${10 ** index}` })?.pathname);
  },

  "util.inspect": () => wrongResults(100, index => inspect({ [`${"-".repeat(index)}\n`.repeat(20)]: 1 })),

  "Date": () => {
    const date = new Date(noon);
    const state = { done: false };
    return inParallel(index => {
      const stale: number[] = [];
      if (index) {
        while (!state.done) date.getUTCFullYear();
        return stale;
      }
      for (let year = 1000; year < 20000; year++) {
        date.setTime(Date.UTC(year, 5));
        if (date.getUTCFullYear() !== year) stale.push(year);
      }
      state.done = true;
      return stale;
    }).flat();
  },

  "Intl": () => {
    const numbers = new Intl.NumberFormat("de");
    const dates = new Intl.DateTimeFormat("de", { timeZone: "America/New_York", dateStyle: "full", timeStyle: "long" });
    const collator = new Intl.Collator("sv");
    const relative = new Intl.RelativeTimeFormat("fr");
    const segmenter = new Intl.Segmenter("en", { granularity: "word" });
    const segments = segmenter.segment(subjects[1]!);
    return wrongResults(30, index => {
      const time = noon + index * 1e10;
      return [
        numbers.format(1234.5 * index),
        numbers.formatRange(index, 5000),
        dates.format(time),
        dates.formatRange(0, time),
        new Date(time).toLocaleTimeString("en-US", { timeZone: "Europe/Berlin" }),
        collator.compare("ä", subjects[index]!),
        "ä".localeCompare("z", index % 2 ? "sv" : "de"),
        relative.formatToParts(1000 ** index, "day"),
        Array.from(segmenter.segment(subjects[index]!), each => each.index),
        segments.containing(7 * index)?.segment,
      ];
    });
  },

  "process.env.TZ": () => {
    const dates = [new Date(noon), new Thread(() => new Date(noon)).join()];
    const hours = () => [...dates, new Date(noon)].map(date => date.getHours());
    const state = { step: 0 };
    process.env.TZ = "UTC";
    const thread = new Thread(() => {
      const before = hours();
      Atomics.store(state, "step", 1);
      Atomics.notify(state, "step");
      while (Atomics.load(state, "step") === 1) hours();
      const after = hours();
      process.env.TZ = "America/New_York";
      return [before, after];
    });
    Atomics.wait(state, "step", 0);
    process.env.TZ = "Asia/Tokyo";
    Atomics.store(state, "step", 2);
    return [...thread.join(), hours()];
  },
};

console.log(JSON.stringify(cases[process.argv[2]!]!()));
