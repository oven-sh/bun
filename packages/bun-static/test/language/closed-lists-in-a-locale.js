const list = new Intl.ListFormat("en"),
  names = new Set(["a", "b"]);
console.log(list.format(names), list.format(names.keys()), list.formatToParts(names).length);
