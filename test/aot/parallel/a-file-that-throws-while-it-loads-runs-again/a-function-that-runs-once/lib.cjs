(function () {
  let count = 10;
  const made = [];
  var late;
  exports.list = () => [made.join(), late];
  exports.next = () => {
    made.push(count);
    return ++count;
  };
  exports.next();
  if (globalThis.attempt === 1) throw new Error("inside");
  late = `late ${globalThis.attempt}`;
  count += globalThis.attempt;
  exports.next();
})();

exports.Named = (() => {
  const text = `load ${globalThis.attempt}`;
  function Named() {
    this.text = text;
  }
  const label = named => named.text + text;
  Named.prototype.label = function () {
    return label(this);
  };
  if (globalThis.attempt === 2) throw new Error(label({ text: "behind " }));
  return Named;
})();
if (globalThis.attempt === 3) throw new Error("at the end");
