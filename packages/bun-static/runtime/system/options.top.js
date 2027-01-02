/** The last value that Bun was given for an option. */
function $optionValue(name) {
  const words = $sys.startupOptions();
  const later = $sys.startupVariable("BUN_OPTIONS")?.split(/\s+/) ?? [];
  const isIt = word => word.split("=")[0] === name;
  // Those of the variable are listed first, but parsed last.
  let at = words.findLastIndex(word => isIt(word) && later.includes(word));
  if (at < 0) at = words.findLastIndex(isIt);
  if (at >= 0) return words[at] === name ? words[at + 1] : words[at].slice(name.length + 1);
}
function $hasEngineOptions() {
  if ($sys.startupVariable("BUN_FEATURE_FLAG_NO_ORPHANS")) return true;
  // Bun only looks at this one while it parses options.
  if ($sys.startupVariable("BUN_INSPECT_PRELOAD") && $sys.startupOptions().length) return true;
  if (!$sys.startupVariable("BUN_OPTIONS")) return false;
  return $sys.startupOptions().some(word => !$data.options.includes(word.split("=")[0]));
}
function $startWithEngine() {
  $prelude.engine("copyVariables", $firstEnv);
  if ($prelude.engine("isInPreload")) {
    // The reply comes once they have all run.
    $prelude.engine("return", false);
    $prelude.engine("copyVariables", $firstEnv);
  }
  if ($inEngine("process.noDeprecation")) process.noDeprecation = true;
  if ($inEngine("process.throwDeprecation")) process.throwDeprecation = true;
}
