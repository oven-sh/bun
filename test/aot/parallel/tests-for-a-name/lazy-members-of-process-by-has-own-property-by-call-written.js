console.log(
  "allowedNodeEnvironmentFlags",
  Object.prototype.hasOwnProperty.call(process, "allowedNodeEnvironmentFlags"),
);
console.log("finalization", Object.prototype.hasOwnProperty.call(process, "finalization"));
console.log("nextTick", Object.prototype.hasOwnProperty.call(process, "nextTick"));
console.log("argv", Object.prototype.hasOwnProperty.call(process, "argv"));
console.log("nothingOfTheKind", Object.prototype.hasOwnProperty.call(process, "nothingOfTheKind"));
console.log("end");
