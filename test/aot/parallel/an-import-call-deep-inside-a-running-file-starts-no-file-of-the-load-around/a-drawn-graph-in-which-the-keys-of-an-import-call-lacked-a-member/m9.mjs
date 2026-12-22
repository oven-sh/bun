(globalThis.waits ??= []).push(
  import("node:os").then(names => "m9>" + Object.keys(names).sort().slice(0, 3).join("+")),
);
export const t9 = "m9";
