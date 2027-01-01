let found: string;
try {
  found = require("no-such-package");
} catch (error) {
  if ((error as { code: string }).code !== "MODULE_NOT_FOUND") throw error;
  found = "fallback";
}
console.log(found);
