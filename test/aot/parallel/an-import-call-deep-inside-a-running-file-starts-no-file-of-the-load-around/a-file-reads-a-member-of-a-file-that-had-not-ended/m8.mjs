(globalThis.waits ??= []).push(
  import("./m9.cjs").then(names => "m8>" + Object.keys(names).sort().slice(0, 3).join("+")),
);
