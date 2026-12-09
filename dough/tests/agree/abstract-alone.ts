"use dough";

abstract class Plugin {
  abstract run(n: i32): i32;
}

function use(plugin: Plugin | null): i32 {
  return plugin === null ? -1 : plugin.run(1);
}

console.log(use(null));
