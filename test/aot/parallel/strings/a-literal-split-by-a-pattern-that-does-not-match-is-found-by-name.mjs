// A pattern that does not match splits a literal into one piece, round after round: the piece is found by a property name of the same text, and so is the literal in a list of its own.
const rows = [
  [/,/, ["needle", "alpha"]],
  [/x+|y$/m, ["gamma", "delta"]],
];
const lines = [];
for (let round = 0; round < 3; round++)
  for (const [pattern, texts] of rows)
    for (const literal of texts) {
      const text = "" + literal;
      const list = text.split(pattern);
      const name = Object.keys(JSON.parse('{"' + literal + '":1}'))[0];
      lines.push(
        [
          round,
          literal,
          list.length,
          list.indexOf(name),
          list.includes(name),
          list.lastIndexOf(name),
          [1, text].indexOf(name),
          [text].includes(name),
          list[0] === name,
        ].join(" "),
      );
    }
console.log(lines.join("\n"));
