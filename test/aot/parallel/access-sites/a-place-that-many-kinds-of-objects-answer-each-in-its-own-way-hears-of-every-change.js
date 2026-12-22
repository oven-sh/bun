// `props.pad` asked at one place of objects of many kinds, each of which answers in its own way: a property that a computed store laid on a literal (in front, behind others, behind many others),
// a field of a class, of another class, of a literal, an own property of an object that unseen text made, a property of the object above; one kind has none. `gap` is the same without the fields: no layout has one under that name.
// THE PLACE REMEMBERS SEVERAL KINDS. EVERY CHANGE THAT ENDS WHAT IT REMEMBERS OF ONE OBJECT ENDS IT FOR THAT ONE, and the others go on finding what they should:
// a removal, a store, an accessor, a store behind a removal, the removal of a neighbor, many more properties, freezing, another prototype, a change, a removal, an accessor above, a shadow;
// AND THE KINDS DIE: their objects are dropped, the collector runs, and 300 new kinds, whose Structures may lie where the dead ones lay, are asked at the same place.
// EACH PLACE IS WARMED ON ITS OWN: every way has a reader of its own for each kind: first by one kind alone, then 3,000 times in turns by the kind that is tried and two others.
// Beside each reader stands one that asks `if (props.pad)` alone, at a place of its own: the same answers, of which only the truth is wanted.
// The ways run in text that the build has not seen, so nothing is known of what a reader is handed and no reader is copied into its caller.
function propsOf(config) {
  const props = {};
  for (const name in config) props[name] = config[name];
  return props;
}
class Box {
  constructor(n) {
    this.pad = n;
  }
}
class Frame {
  constructor(n) {
    this.a = n;
    this.b = n;
    this.pad = n;
  }
}
function recordOf(n) {
  return { x: n, y: n, z: n, pad: n };
}
const readersOfPad = [
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
  o => o.pad,
];
const readersOfGap = [
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
  o => o.gap,
];
const askersOfPad = [
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
  function (o) {
    if (o.pad) return "+";
    return "-";
  },
];
const askersOfGap = [
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
  function (o) {
    if (o.gap) return "+";
    return "-";
  },
];
console.log(
  new Function(
    "readersOf",
    "askersOf",
    "propsOf",
    "Box",
    "Frame",
    "recordOf",
    "collect",
    `
    const lines = [];
    for (const name of ["pad", "gap"]) {
        let next = 0;
        const many = { }; for (let i = 0; i < 14; i++) many["m" + i] = i;
        const kinds = [
            (tag, holder) => i => propsOf({ [name]: i, [tag]: 1 }),
            (tag, holder) => i => propsOf({ [tag]: 1, b: 2, [name]: i }),
            (tag, holder) => i => propsOf({ ...many, [tag]: 1, [name]: i }),
            (tag, holder) => i => name === "pad" ? new Box(i) : propsOf({ c: 1, [tag]: 1, d: 2, [name]: i }),
            (tag, holder) => i => name === "pad" ? new Frame(i) : propsOf({ c: 1, d: 2, e: 3, [tag]: 1, [name]: i }),
            (tag, holder) => i => name === "pad" ? recordOf(i) : ({ [tag]: 1, f: 2, [name]: i, g: 3 }),
            (tag, holder) => i => ({ [tag]: 1, [name]: i }),
            (tag, holder) => i => Object.create(holder),
            (tag, holder) => i => propsOf({ [tag]: 1, h: i }),
        ];
        const ways = [
            (one, holder) => { delete one[name]; },
            (one, holder) => { one[name] = "stored"; },
            (one, holder) => { Object.defineProperty(one, name, { get() { return "an accessor, of " + (this === one); }, configurable: true }); },
            (one, holder) => { delete one[name]; one[name] = "stored behind a removal"; },
            (one, holder) => { for (const key of Object.keys(one)) { if (key !== name) { delete one[key]; break; } } },
            (one, holder) => { for (let i = 0; i < 20; i++) one["more" + i] = i; },
            (one, holder) => { Object.freeze(one); Object.freeze(holder); },
            (one, holder) => { Object.setPrototypeOf(one, { [name]: "another prototype" }); delete one[name]; },
            (one, holder) => { holder[name] = "changed above"; },
            (one, holder) => { delete holder[name]; },
            (one, holder) => { Object.defineProperty(holder, name, { get() { return "an accessor above, of " + (this === one); } }); },
            (one, holder) => { Object.defineProperty(one, name, { value: "a shadow", writable: false }); },
            (one, holder) => { for (let i = 0; i < 20; i++) holder["more" + i] = i; delete holder.more3; holder[name] = "above, behind many"; },
            (one, holder) => { Object.setPrototypeOf(holder, new Proxy({ }, { get(target, key) { return key === name ? "a proxy above" : undefined; } })); delete holder[name]; delete one[name]; },
        ];
        for (let kind = 0; kind < kinds.length; kind++) {
            for (let way = 0; way < ways.length; way++) {
                const tag = "t" + name + kind + "x" + way;
                const holder = { first: 1, [name]: "above" };
                let makers = kinds.map(make => make(tag, holder));
                const has = askersOf[name][next];
                const plainly = readersOf[name][next++];
                const read = object => has(object) + plainly(object);
                const all = () => makers.map((make, index) => read(make(index))).join(" ");
                let sum = 0;
                const count = text => { sum += text.length + (text[0] === "+" ? 100 : 0); };
                for (let turn = 0; turn < 200; turn++) count(read(makers[(kind + 1) % makers.length](turn)));
                const turns = [kind, (kind + 3) % makers.length, kind, (kind + 5) % makers.length];
                for (let turn = 0; turn < 3000; turn++) count(read(makers[turns[turn % turns.length]](turn)));
                let one = makers[kind](1), other = makers[kind](2);
                lines.push(name + " " + kind + " " + way + ": " + sum + " . " + all());
                ways[way](one, holder);
                lines.push(" > " + read(one) + " | " + read(other) + " | " + all());
                collect();
                for (let turn = 0; turn < 3000; turn++) count(read(makers[turns[turn % turns.length]](turn)));
                lines.push(" > " + sum + " | " + read(one) + " | " + read(other) + " | " + all());
                one = other = makers = null;
                collect();
                collect();
                let said = "";
                for (let fresh = 0; fresh < 300; fresh++) {
                    const config = { };
                    for (let i = 0; i < fresh % 5; i++) config["n" + tag + fresh + i] = i;
                    if (fresh % 3) config[name] = fresh;
                    config["z" + tag + fresh] = 1;
                    const made = fresh % 2 ? propsOf(config) : config;
                    const value = read(made);
                    if (value !== (fresh % 3 ? "+" + fresh : "-undefined")) said += " " + fresh + ":" + value;
                }
                lines.push(" > the new kinds:" + (said || " each finds its own"));
            }
        }
    }
    return lines.join("\\n");
`,
  )(
    { pad: readersOfPad, gap: readersOfGap },
    { pad: askersOfPad, gap: askersOfGap },
    propsOf,
    Box,
    Frame,
    recordOf,
    () => Bun.gc(true),
  ),
);
