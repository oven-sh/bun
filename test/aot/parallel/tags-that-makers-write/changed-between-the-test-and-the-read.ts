type Shape = { kind: "circle"; r: number } | { kind: "square"; s: number } | { kind: "none" };
function area(x: Shape): unknown {
  if (x.kind === "circle") return x.r * 3;
  if (x.kind === "square") return x.s * x.s;
  return "none:" + x.kind;
}
function name(x: Shape): unknown {
  switch (x.kind) {
    case "circle":
      return "c" + x.r;
    case "square":
      return "s" + x.s;
    default:
      return "n" + (x as any).r + (x as any).s;
  }
}
function not(x: Shape): unknown {
  return x.kind !== "circle" ? (x.kind !== "square" ? "n" : x.s) : x.r;
}
function show(run: () => unknown): string {
  try {
    return String(run());
  } catch (error) {
    return (error as Error).constructor.name;
  }
}
function all(x: unknown): string {
  return show(() => area(x as Shape)) + "," + show(() => name(x as Shape)) + "," + show(() => not(x as Shape));
}
const circle = (): Shape => ({ kind: "circle", r: 2 });
const square = (): Shape => ({ kind: "square", s: 3 });
const none = (): Shape => ({ kind: "none" });
function odd(x: Shape, change: (x: any) => void): unknown {
  if (x.kind === "circle") {
    change(x);
    return x.r + ":" + x.kind;
  }
  return "no";
}
function deed(): unknown[] {
  return [
    odd(circle(), x => {
      x.kind = "square";
    }),
    odd(circle(), x => {
      delete x.r;
    }),
    odd(circle(), x => {
      x.r = "text";
    }),
  ];
}
for (let round = 0; round < 3; round++)
  console.log(all(circle()), all(square()), all(none()), deed().map(all).join(" "));
