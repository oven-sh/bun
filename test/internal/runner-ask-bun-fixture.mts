// Run by runner-ask-bun.test.ts, under Bun and under Node: `<runtime> runner-ask-bun-fixture.mts <empty folder>`.
// It asks stand-ins for an executable of Bun (this runtime with `-e`) and prints what askBun() gave for each, as JSON.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { askBun, type Answer, type AskOptions } from "../../scripts/ask-bun.ts";

const folder = process.argv[2]!;
const file = (name: string) => join(folder, name);
const ask = (code: string, options: AskOptions) => askBun(process.execPath, ["-e", code], options);
// No stand-in runs this long.
const long = { grace: 10 * 60_000 };

const answers = `console.log("  1.4.6-canary.1+abcdef123\\n")`;
/** Says that it runs: the file `started` is there with the id of the process in it, or it is not there. */
const saysThatItRuns = (started: string) => `
  const fs = require("node:fs");
  fs.writeFileSync(${JSON.stringify(file(started) + ".part")}, String(process.pid));
  fs.renameSync(${JSON.stringify(file(started) + ".part")}, ${JSON.stringify(file(started))});
`;
/** Answers once the file `release` is there. */
const answersWhenReleased = (started: string, release: string) => `
  ${saysThatItRuns(started)}
  const poll = setInterval(() => {
    if (!fs.existsSync(${JSON.stringify(file(release))})) return;
    clearInterval(poll);
    ${answers};
  }, 5);
`;
const neverAnswers = (started: string) => `
  ${saysThatItRuns(started)}
  setInterval(() => {}, 1000);
`;

/** Whether the stand-in that writes the file `name` got to run. False where askBun() gave it up before. */
async function hasStarted(asked: Promise<Answer>, name: string) {
  const appears = async () => {
    // Not a reason for this process to go on where the stand-in never starts.
    while (!existsSync(file(name))) await new Promise(resolve => setTimeout(resolve, 5).unref());
    return true;
  };
  return Promise.race([asked.then(() => false), appears()]);
}

/** Whether the process that wrote its id into the file `name` is no more. */
function isGone(name: string) {
  try {
    process.kill(Number(readFileSync(file(name), "utf8")), 0);
    return false;
  } catch {
    return true;
  }
}

const cases: Record<string, () => Promise<object>> = {
  "it answers": () => ask(answers, long),
  "it prints and exits with 3": () => ask(`${answers}; process.exitCode = 3`, long),
  "it prints nothing": () => ask("0", long),
  "a signal ends it": () => ask(`${answers}; process.kill(process.pid, "SIGKILL")`, long),
  "the file is not there": () => askBun(file("no-such-bun"), ["--revision"], long),
  "the file is a folder": () => askBun(folder, ["--revision"], long),

  // The limit is 1 ms, and starting the stand-in alone takes longer. A limit that counts from the call ends it before it answers.
  "no limit runs while the work beside it does": async () => {
    const { promise: work, resolve: endWork } = Promise.withResolvers<void>();
    const asked = ask(answersWhenReleased("waits.started", "waits.release"), { until: work, grace: 1 });
    if (await hasStarted(asked, "waits.started")) writeFileSync(file("waits.release"), "");
    const answer = await asked;
    endWork();
    return answer;
  },
  "the limit counts from the end of the work beside it": async () => {
    const { promise: work, resolve: endWork } = Promise.withResolvers<void>();
    const asked = ask(neverAnswers("ended.started"), { until: work, grace: 1 });
    const ranUntilTheWorkEnded = await hasStarted(asked, "ended.started");
    endWork();
    return { ...(await asked), ranUntilTheWorkEnded, isGone: ranUntilTheWorkEnded && isGone("ended.started") };
  },
  "work that failed has ended too": async () => {
    const { promise: work, reject: failWork } = Promise.withResolvers<void>();
    const asked = ask(neverAnswers("failed.started"), { until: work, grace: 1 });
    const ranUntilTheWorkEnded = await hasStarted(asked, "failed.started");
    failWork(new Error("the driver died"));
    return { ...(await asked), ranUntilTheWorkEnded, isGone: ranUntilTheWorkEnded && isGone("failed.started") };
  },
  "the limit counts from the call where no work is beside it": () => ask(neverAnswers("alone.started"), { grace: 1 }),
};

const results = await Promise.all(Object.entries(cases).map(async ([name, run]) => [name, await run()] as const));
console.log(JSON.stringify(Object.fromEntries(results)));
