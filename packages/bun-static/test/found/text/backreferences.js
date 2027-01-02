// The cases of a letter that a backreference tells apart. If this differs after an update of ICU or WebKit, see "is_newer_pair" in text.h.
for (const pattern of [/^(.+)\1$/i, /^(.+)\1$/iu]) {
  const [distinct, firsts] = [[], new Map()];
  for (let code = process.argv.length; code < 0x20000; code++) {
    const letter = String.fromCodePoint(code);
    // A capital of several letters may belong to more than one.
    const capital = letter.toUpperCase();
    if (capital !== letter && !firsts.has(capital)) firsts.set(capital, letter);
    for (const other of [capital, letter.toLowerCase(), firsts.get(capital) ?? letter])
      if (other !== letter && !pattern.test(letter + other)) distinct.push(code.toString(16));
  }
  console.log(distinct.join(" "));
}
