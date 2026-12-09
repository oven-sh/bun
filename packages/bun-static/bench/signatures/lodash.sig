# shortOut reads the clock while the modules load.
build Date.now

# This program clones parsed JSON, and sorts and groups it by the name of a property.
type Data = undefined | null | boolean | number | string | plain | array

generic arrayMap baseUnary
in _initCloneArray.js
  array: array
in _baseClone.js
  initCloneByTag(_, _, _): unreached
in _baseIteratee.js
  value: string | function
in /sortBy.js
  collection: Data
in _baseProperty.js
  object: Data
in _baseGet.js
  object: Data
