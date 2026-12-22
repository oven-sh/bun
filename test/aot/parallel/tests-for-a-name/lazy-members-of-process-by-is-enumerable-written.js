console.log(
  "allowedNodeEnvironmentFlags",
  Object.prototype.propertyIsEnumerable.call(process, "allowedNodeEnvironmentFlags"),
);
console.log("finalization", Object.prototype.propertyIsEnumerable.call(process, "finalization"));
console.log("nextTick", Object.prototype.propertyIsEnumerable.call(process, "nextTick"));
console.log("argv", Object.prototype.propertyIsEnumerable.call(process, "argv"));
console.log("nothingOfTheKind", Object.prototype.propertyIsEnumerable.call(process, "nothingOfTheKind"));
console.log("end");
