globalThis.ran = `${globalThis.ran ?? ""}${(function () {
  return this === undefined ? "strict" : "sloppy";
})()};`;
throw new Error("thrown by the file");
