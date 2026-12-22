globalThis.ran = `${globalThis.ran ?? ""}${(function () {
  return this === undefined ? "strict" : "sloppy";
})()};`;
