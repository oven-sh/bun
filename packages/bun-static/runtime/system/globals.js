// The names of the global object. The prelude only has those that the program spells.

const [NAMES, UNLISTED_NAMES] = [$data.globalNames, new Set($data.unlistedGlobals)];
const [WITH_UNLISTED, WITH_NAMES, WITH_SYMBOLS] = [1, 2, 4];

/** The mode is that of the prelude's listKeys. */
function keysOfGlobal(mode) {
  const own = new Set($prelude.ownKeys(globalThis));
  const names = NAMES.filter(name => own.has(name) || !$prelude.wasChanged(globalThis, name));
  const keys = new Set([...names, ...own.values().filter(key => $prelude.wasChanged(globalThis, key))]);
  const isListed = key =>
    own.has(key)
      ? !($prelude.flagsOf(globalThis, key) & require("./printedMembers").UNLISTED)
      : !UNLISTED_NAMES.has(key);
  return [...keys]
    .filter(
      key => mode & (typeof key === "string" ? WITH_NAMES : WITH_SYMBOLS) && (mode & WITH_UNLISTED || isListed(key)),
    )
    .sort((a, b) => (typeof a === "symbol") - (typeof b === "symbol"));
}

module.exports = {
  /** Mode 0 is for "for in". */
  keysOf: mode => (mode ? keysOfGlobal(mode) : $prelude.isPolluted() ? undefined : keysOfGlobal(WITH_NAMES)),
  has: name => (NAMES.includes(name) && !$prelude.wasChanged(globalThis, name)) || undefined,
};
