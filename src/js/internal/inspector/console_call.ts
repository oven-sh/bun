// Emits one console message to attached inspector sessions only.
const inspectorConsoleCall = $newCppFunction("BunDebugger.cpp", "jsFunction_inspectorConsoleCall", 1);

// Ids match Bun::InspectorConsoleMethod in BunDebugger.h.
const InspectorConsoleMethod = {
  log: 0,
  info: 1,
  debug: 2,
  warn: 3,
  error: 4,
  dir: 5,
  dirxml: 6,
  table: 7,
  trace: 8,
  clear: 9,
  assert: 10,
  group: 11,
  groupCollapsed: 12,
  groupEnd: 13,
  count: 14,
  countReset: 15,
  profile: 16,
  profileEnd: 17,
  time: 18,
  timeLog: 19,
  timeEnd: 20,
  timeStamp: 21,
};

export default { InspectorConsoleMethod, inspectorConsoleCall };
