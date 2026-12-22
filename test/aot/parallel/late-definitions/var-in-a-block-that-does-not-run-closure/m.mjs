if (globalThis.neverSet) {
  var v = function () {
    return 1;
  };
}
export const read = () => v;
