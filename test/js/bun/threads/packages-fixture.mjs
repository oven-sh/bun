// Arguments: package, number of threads. With 0 it runs on the main thread, also in a Bun without threads.
// All threads share one instance of each package. Most packages are not safe that way, so read its module variables before you add one.
import * as acorn from "acorn";
import * as devalue from "devalue";
import iconv from "iconv-lite";
import jws from "jws";
import camelCase from "lodash/camelCase.js";
import cloneDeep from "lodash/cloneDeep.js";
import groupBy from "lodash/groupBy.js";
import isEqual from "lodash/isEqual.js";
import merge from "lodash/merge.js";
import sortBy from "lodash/sortBy.js";
import semver from "semver";

const times = (count, make) => Array.from({ length: count }, (_, i) => make(i));
const records = times(40, id => ({
  id,
  name: `record number_${id} é`,
  score: ((id * 37) % 11) / 4,
  tags: times(id % 5, i => "tag" + i),
  nested: { ["key" + (id % 7)]: [id, { at: new Date(id * 1e9) }] },
}));

// Each runs on the main thread first, and returns the job.
const packages = {
  // A call has its own parser. All step the lastIndex of one RegExp, and fill one cache with RegExps that are alike.
  "acorn": () => job => {
    const part = i => `
      export class C${job}_${i} extends Base { #x = ${i}.5; static async *m({ a, b: [c = 1, ...d] }) { yield await a?.[c] ?? d; } }
      let ${"/* gap */ ".repeat(i)} v${i} = \`a\${${job} ** 2}α\` + /(?<n>\\p{L}+)\\k<n>/u.source;
      async ${" ".repeat(job % 9)} function f${i}() { "use strict"; for (let [k] of v${i}) if (k) continue; else throw k; }`;
    try {
      const source = times(6, part).join("") + (job % 10 ? "" : "let v0;");
      return acorn.parse(source, { ecmaVersion: 2022 + (job % 3), sourceType: "module", locations: true });
    } catch (error) {
      if (job % 10) throw error;
      return error.message;
    }
  },

  // No paths in strings: their cache is asked and read in two steps.
  "lodash": () => job => {
    const copy = cloneDeep(records);
    const wasEqual = isEqual(copy, records);
    merge(copy[job % 40], records[(job * 7) % 40], { ["job" + job]: job });
    const sorted = sortBy(copy, it => (it.score * job) % 3);
    return [wasEqual, isEqual(copy, records), groupBy(sorted, it => camelCase(it.name).slice(0, 13))];
  },

  // All read, reorder and evict the entries of one Map. A miss only parses the range again.
  "semver"() {
    const versions = times(12, i => `${i % 4}.${i * 3}.${i}${i % 5 ? "" : "-beta." + i}`);
    return job =>
      times(20, i => {
        const range = `^${i % 4}.${i}.${job} || ~${job % 4}.${i} || >=3.${i} <4`;
        return [semver.validRange(range), semver.maxSatisfying(versions, range)];
      });
  },

  // It has no state.
  "devalue"() {
    const common = { records, byId: new Map(records.map(it => [it.id, it])), seen: new Set([1n, -0, NaN, /a/g]) };
    common.self = common;
    return job => devalue.uneval(devalue.parse(devalue.stringify({ job, common, again: records[job % 40] })));
  },

  // The first use of an encoding publishes tables before they are filled, so the main thread makes it.
  "iconv-lite"() {
    const encodings = ["shift_jis", "koi8-r", "utf-16be", "utf-7"];
    for (const encoding of encodings) iconv.decode(iconv.encode("a", encoding), encoding);
    return job =>
      encodings.map(encoding => {
        const bytes = iconv.encode(times(60, i => `日本語 ${job} привет ${i}`).join(), encoding);
        return [bytes.toString("base64"), iconv.decode(bytes, encoding)];
      });
  },

  // It has no state, and uses node:crypto.
  "jws": () => job =>
    records.slice(0, 10).map(record => {
      const token = jws.sign({ header: { alg: "HS256" }, payload: { job, record }, secret: "secret" + job });
      return [jws.decode(token), jws.verify(token, "HS256", "secret" + job), jws.verify(token, "HS256", "other")];
    }),
};

const run = packages[process.argv[2]]();
const threads = Number(process.argv[3]);
const jobs = 64;
const results = new Array(jobs);
if (threads) {
  const gate = { waiting: threads };
  const work = first => {
    if (Atomics.sub(gate, "waiting", 1) === 1) Atomics.notify(gate, "waiting");
    for (let waiting; (waiting = Atomics.load(gate, "waiting")); ) Atomics.wait(gate, "waiting", waiting);
    for (let job = first; job < jobs; job += threads) results[job] = run(job);
  };
  for (const thread of times(threads, first => new Thread(work, first))) thread.join();
} else {
  for (let job = 0; job < jobs; job++) results[job] = run(job);
}
console.log(times(jobs, job => Bun.hash(JSON.stringify(results[job])).toString(16)).join("\n"));
