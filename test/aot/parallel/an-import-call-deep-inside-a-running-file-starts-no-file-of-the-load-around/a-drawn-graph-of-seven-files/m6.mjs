(globalThis.waits ??= []).push(
  import("node:os").then(names => "m6>" + Object.keys(names).sort().slice(0, 3).join("+")),
);
export const t6 = "m6";
