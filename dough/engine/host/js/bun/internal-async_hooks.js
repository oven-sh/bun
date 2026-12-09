// From Bun's src/js/internal/async_hooks by tools/port-node.ts
"use strict";
var activeHooks = 0;
function enabledHooksExist() {
  return activeHooks > 0;
}
function markHookEnabled() {
  activeHooks += 1;
}
function markHookDisabled() {
  if (activeHooks > 0)
    activeHooks -= 1;
}
var owner_symbol = Symbol("owner_symbol"), in_default = {
  enabledHooksExist,
  markHookEnabled,
  markHookDisabled,
  symbols: { owner_symbol }
};
module.exports = in_default;

// From src/js/internal/async_hooks.ts:
// Minimal port of node's lib/internal/async_hooks.js surface for
// --expose-internals consumers (vendored node tests). Bun's createHook is a
// stub whose callbacks never fire; what CAN be tracked honestly is whether
// any hook is currently enabled, which is all enabledHooksExist() reports.
