// The cases of a letter that a backreference tells apart. If this differs after an update of ICU or WebKit, see "is_newer_pair" in text.h.
for (const pattern of [/^(.+)\1$/i, /^(.+)\1$/iu]) {
  const distinct = [];
  for (let code = process.argv.length; code < 0x20000; code++) {
    const letter = String.fromCodePoint(code);
    for (const other of [letter.toUpperCase(), letter.toLowerCase()])
      if (other !== letter && !pattern.test(letter + other)) distinct.push(code.toString(16));
  }
  console.log(distinct.join(" "));
}
