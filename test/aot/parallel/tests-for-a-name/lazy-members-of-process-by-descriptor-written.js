console.log(
  "allowedNodeEnvironmentFlags",
  Object.getOwnPropertyDescriptor(process, "allowedNodeEnvironmentFlags") !== undefined,
);
console.log("finalization", Object.getOwnPropertyDescriptor(process, "finalization") !== undefined);
console.log("nextTick", Object.getOwnPropertyDescriptor(process, "nextTick") !== undefined);
console.log("argv", Object.getOwnPropertyDescriptor(process, "argv") !== undefined);
console.log("nothingOfTheKind", Object.getOwnPropertyDescriptor(process, "nothingOfTheKind") !== undefined);
console.log("end");
