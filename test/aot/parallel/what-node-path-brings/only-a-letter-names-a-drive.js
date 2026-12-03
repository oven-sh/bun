// toNamespacedPath() looks at what resolve() answers, which a replacement may start with any character.
const { win32 } = require("node:path");
win32.resolve = text => text;
for (const first of "@AZ[`az{1\u00e9") console.log(win32.toNamespacedPath(first + ":\\a"), win32.toNamespacedPath(first + ":a"), win32.toNamespacedPath(first + "a\\"));
