// BUN_JSC_useJSONSourceTextAccess=0 takes JSON.rawJSON and JSON.isRawJSON away.
// Env: BUN_JSC_useJSONSourceTextAccess=0
try {
  console.log(typeof JSON.rawJSON, JSON.stringify({ exact: JSON.rawJSON("1e1000") }));
} catch (error) {
  console.log(error.constructor.name + ": " + error.message);
}
try {
  console.log(typeof JSON.isRawJSON, JSON.isRawJSON({}));
} catch (error) {
  console.log(error.constructor.name + ": " + error.message);
}
console.log("rawJSON" in JSON, Object.hasOwn(JSON, "isRawJSON"), JSON.rawJSON?.("1"), JSON.isRawJSON?.(1));
console.log(JSON.stringify(JSON.parse('{"kept":[1,"two"]}')));
