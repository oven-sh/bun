console.log(
  "allowedNodeEnvironmentFlags",
  Reflect.getOwnPropertyDescriptor(process, "allowedNodeEnvironmentFlags") !== undefined,
);
console.log("finalization", Reflect.getOwnPropertyDescriptor(process, "finalization") !== undefined);
console.log("nextTick", Reflect.getOwnPropertyDescriptor(process, "nextTick") !== undefined);
console.log("argv", Reflect.getOwnPropertyDescriptor(process, "argv") !== undefined);
console.log("nothingOfTheKind", Reflect.getOwnPropertyDescriptor(process, "nothingOfTheKind") !== undefined);
console.log("end");
