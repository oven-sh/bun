// Names that sloppy code assigns, while the global object goes by other names.
const n = process.argv.length;
const scope = typeof window === "undefined" ? global : window;
scope.visits = 10;
Object.assign(global, { total: 5 });
(function (o) {
  o.Library = { version: 1 };
})(globalThis);

visits += n;
total += n;
settings = { n };
if (typeof Library === "undefined") Library = { version: 2 };
console.log(scope.visits, total, scope.settings, Library);

try {
  console.log(registry);
} catch (error) {
  registry = error.name;
}
class Strict {
  static mistake() {
    misspelled = n;
  }
}
try {
  Strict.mistake();
} catch (error) {
  console.log(registry, error.message);
}
with ({ absent: null }) console.log(absent?.());
