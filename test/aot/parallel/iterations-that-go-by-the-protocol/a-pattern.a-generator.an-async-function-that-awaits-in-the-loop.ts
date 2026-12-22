const log: string[] = [];
const say = (...parts: unknown[]) => {
  log.push(parts.map(String).join(" "));
};
const hidden = (x: unknown): any => [x][JSON.parse("0")];
const litter = () => {
  let kept: unknown[] = [];
  for (let i = 0; i < 400; i++) kept = [kept.length, { i }, "t" + i];
  return kept.length;
};
const make = (n: number): any =>
  hidden(
    (function* () {
      try {
        for (let i = 0; i < n; i++) yield i * 10;
      } finally {
        say("generator ends");
      }
    })(),
  );
async function run(depth: number): Promise<unknown> {
  const [a, b] = make(5);
  say("ab", a, b);
  await null;
  return "end";
}
for (let round = 0; round < 30; round++) {
  log.length = 0;
  try {
    say(await run(0));
  } catch (error) {
    say("came out", (error as Error).message);
  }
}
console.log(log.join("\n"));
