// Spelled: \b(parseEnv|loadEnvFile)\b

function parseEnv(content) {
  if (typeof content !== "string") return $leaveToEngine("node:util.parseEnv", content);
  const [found, variables] = [$sys.variablesIn(content), {}];
  let at = 0;
  function next() {
    let length = 0;
    for (let n = 0; n < 4; n++) length = (length << 8) | found.charCodeAt(at++);
    return found.slice(at, (at += length));
  }
  for (let count = 1; at < found.length; count++) $prelude.addMember(variables, next(), next(), count);
  return variables;
}
$provide("node:util.parseEnv", parseEnv);

// As in src/js/builtins/ProcessObjectInternals.ts.
$provide("process.loadEnvFile", function loadEnvFile(path) {
  if (path !== undefined) require("internal/validators").validateString(path, "path");
  const content = require("node:fs").readFileSync(path ?? ".env", "utf8");
  for (const [name, value] of Object.entries(parseEnv(content))) process.env[name] ??= value;
});
