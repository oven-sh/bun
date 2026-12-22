// Spelled: \b(parseEnv|loadEnvFile)\b

function parseEnv(content) {
  if (typeof content !== "string") return $leaveToEngine("node:util.parseEnv", content);
  const [found, entries] = [$sys.variablesIn(content), []];
  $prelude.needRoomToCopy(found.length / 2);
  for (let n = 0; n < found.length; n += 2) entries.push([found[n], found[n + 1]]);
  $prelude.needRoomToCopy(entries.length);
  return Object.fromEntries(entries);
}
$provide("node:util.parseEnv", parseEnv);

// As in src/js/builtins/ProcessObjectInternals.ts.
$provide("process.loadEnvFile", function loadEnvFile(path) {
  if (path !== undefined) require("internal/validators").validateString(path, "path");
  const content = require("node:fs").readFileSync(path ?? ".env", "utf8");
  for (const [name, value] of Object.entries(parseEnv(content))) process.env[name] ??= value;
});
