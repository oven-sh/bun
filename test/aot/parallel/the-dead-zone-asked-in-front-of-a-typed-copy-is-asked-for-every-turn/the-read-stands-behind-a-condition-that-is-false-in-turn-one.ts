// The reads stand behind a condition that is false in turn one and true in turn two: no throw in turn one.
// STATISTIC: CapturedVariableReadsHoisted >= 0
const said: string[] = [];
function tell(what: () => unknown) {
  try {
    said.push(String(what()));
  } catch (error: any) {
    said.push(error.constructor.name + ": " + error.message);
  }
}
const through = new Function("x", "return x");
function outer(turnsEarly: number) {
  const log: string[] = [];
  let seen = 0;
  const holder = {
    get mark() {
      log.push("g");
      return 1;
    },
  };
  function note(i: number) {
    log.push("n" + i);
  }
  function measure(flag: boolean, turns: number): number {
    let total = 0;
    for (let i = 0; i < turns; i++) {
      seen = i + 1;
      if (i > 0) {
        if (flag) total += text.length & 7;
        else total += (text.length + 1) & 7;
        total += text.charCodeAt(i & 3) & 15;
      }
    }
    return total;
  }
  (globalThis as any).held = measure;
  let early = "";
  try {
    early += (globalThis as any).held(true, turnsEarly);
  } catch (error: any) {
    early += error.constructor.name;
  }
  early += "/" + seen + "/" + log.join("");
  let text: string = through("abcd");
  return early + ":" + (globalThis as any).held(false, 3) + "/" + seen + "/" + log.join("");
}
for (const turns of [0, 1, 2, 3, 0]) tell(() => outer(turns));
console.log(said.join(" | "));
