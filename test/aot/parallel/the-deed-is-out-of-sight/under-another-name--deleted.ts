const strip: (o: any, k: string) => void = [new Function("o", "k", "delete o[k]") as any][JSON.parse("0")];
const define: typeof Object.defineProperty = (Object as any)[JSON.parse('"defineProperty"')];
const freeze: typeof Object.freeze = (Object as any)[JSON.parse('"freeze"')];
const unseen = (x: any): any => [x][JSON.parse("0")];
const say = (value: unknown): string => typeof value + ":" + String(value);
interface Row {
  first: number;
  second: number;
  third: string;
}
function make(seed: number): Row {
  return { first: seed, second: seed + 1, third: "t" + seed };
}
const shelf: Row[] = [];
const key: string = unseen("second");
function run(x: Row, c: boolean): string {
  const y = shelf[0];
  const a = x.first,
    b = x.second,
    p = y.first,
    q = y.second;
  if (c) {
    strip(y, "second");
  }
  const e: unknown = x.first,
    f: unknown = x.second,
    g: unknown = x.third;
  return say(a) + say(b) + say(p) + say(q) + " > " + say(e) + say(f) + say(g);
}
const runs: ((...all: any[]) => any)[] = [run, unseen(run)];
unseen(make(0));
let last: unknown = "";
for (let i = 0; i < 300; i++) {
  const one = unseen(make(i));
  shelf[0] = one;
  last = runs[JSON.parse("0")](one, unseen(false));
}
console.log("warm", last);
const odd = unseen(make(5));
shelf[0] = odd;
console.log("hurt", runs[JSON.parse("0")](odd, unseen(true)));
console.log("kept", say(unseen(odd).second), Object.keys(odd).join());
console.log("again", runs[JSON.parse("0")](odd, unseen(false)));
const whole = unseen(make(6));
shelf[0] = whole;
console.log("whole", runs[JSON.parse("0")](whole, unseen(false)));
export {};
