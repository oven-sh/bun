// A module stores a method into its exports, and the link guesses that they have the slot of the literal above, whose method is made when it is first read.
(() => {
  var flag = 1;
  var modules = {
    0: function (exports) {
      var made = (() => ({
        value: 1,
        ...(flag
          ? {
              run: function (x) {
                return [x, captured];
              },
            }
          : null),
      }))();
      var captured = 5;
      exports.value = made.value;
      exports.run = made.run;
    },
    4: function () {},
  };
  function load(id) {
    const exports = {};
    modules[id].call({}, exports);
    const values = Object.entries(exports).map(([name, value]) => [
      name,
      typeof value === "function" ? value(2) : value,
    ]);
    console.log(JSON.stringify(values));
  }
  load(0);
  load(4);
})();
