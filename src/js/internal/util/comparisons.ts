// Deep-equality helpers shared by node:assert and node:util.
"use strict";

const isDeepEqual = $newCppFunction("NodeUtilTypesModule.cpp", "jsFunctionIsDeepEqual", 2);

// Native comparator: node semantics including [[Prototype]] identity.
// Third arg truthy = skipPrototype (Assert class option, node's
// kStrictWithoutPrototypes mode). node v26.3.0 exposes fn.length === 3.
const isDeepStrictEqual = $newCppFunction("NodeUtilTypesModule.cpp", "jsFunction_isDeepStrictEqual", 3);

const isPartialStrictEqual = $newCppFunction("NodeUtilTypesModule.cpp", "jsFunction_isPartialDeepStrictEqual", 2);

export default { isDeepEqual, isDeepStrictEqual, isPartialStrictEqual };
