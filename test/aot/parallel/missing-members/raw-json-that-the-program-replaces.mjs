// The realm has JSON.rawJSON and JSON.isRawJSON. A store that lays a member only where there is none is passed over, and a plain store replaces the member for every call after it.
console.log(JSON.stringify(JSON.rawJSON("7")), JSON.isRawJSON(1));
JSON.rawJSON ??= () => "never laid";
JSON.isRawJSON ??= () => "never laid";
console.log(JSON.stringify(JSON.rawJSON("7")), JSON.isRawJSON(1));
const builtIns = [JSON.rawJSON, JSON.isRawJSON];
JSON.rawJSON = text => "stored by the program: " + text;
JSON.isRawJSON = value => "stored by the program: " + typeof value;
console.log(JSON.stringify(JSON.rawJSON("7")), JSON.isRawJSON(1));
[JSON.rawJSON, JSON.isRawJSON] = builtIns;
console.log(JSON.stringify(JSON.rawJSON("7")), JSON.isRawJSON(1));
delete JSON.rawJSON;
delete JSON.isRawJSON;
for (const call of [() => JSON.rawJSON("7"), () => JSON.isRawJSON(1)]) {
  try {
    call();
  } catch (error) {
    console.log(error.constructor.name);
  }
}
