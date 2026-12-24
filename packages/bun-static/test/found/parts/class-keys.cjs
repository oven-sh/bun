// The heritage and the keys of a class are strict code, even in a sloppy function.
const at = process.argv.length - 1;
for (const attempt of [
  list =>
    class {
      [(list[at] = 0)]() {}
    },
  list =>
    class {
      get [(list[at] ??= 0)]() {}
    },
  list =>
    class {
      [list[0]++] = 1;
    },
  list =>
    class {
      [delete list[0]]() {}
    },
  list =>
    class {
      [([list.x] = [1])]() {}
    },
  list => class extends ((list.x = 0), Object) {},
  () =>
    class {
      [(NaN = 1)]() {}
    },
  function self() {
    return class {
      [(self = 1)]() {}
    };
  },
  list => {
    const made = class {
      [list[0]]() {}
    };
    list[0] = 2;
    delete list[0];
    return made;
  },
])
  for (const list of [Object.freeze([1, , 3]), [1, , 3]])
    try {
      console.log(Object.getOwnPropertyNames(attempt(list).prototype).join(), JSON.stringify({ ...list }));
    } catch (error) {
      console.log(error.name);
    }
