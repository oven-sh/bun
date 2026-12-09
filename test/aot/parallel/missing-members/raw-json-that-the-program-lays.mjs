// BUN_JSC_useJSONSourceTextAccess=0 takes JSON.rawJSON and JSON.isRawJSON away, and the program lays its own where the realm has none, as a polyfill does. The build sees the stores, so the names stay open.
// Env: BUN_JSC_useJSONSourceTextAccess=0
JSON.rawJSON ??= text => "laid by the program: " + text;
JSON.isRawJSON ??= () => "laid by the program";
console.log(JSON.stringify(JSON.rawJSON("7")), JSON.isRawJSON(1));
