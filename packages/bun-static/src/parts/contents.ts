// Tells the loads, calls and parameters whether their results become integers or whole values, as `declare` of linearize.ts does.

/** Each declaration is twice a line, plus one for a whole value. */
export function declare(lines: string[], declarations: number[]) {
  const sets: number[][] = [];
  for (const line of lines)
    if (line.startsWith("Set")) (sets[+line.slice(line.lastIndexOf(" "))] ??= []).push(parseInt(line.slice(4)));
  const [ofLines, ofVariables] = [new Uint8Array(lines.length), [] as number[]];
  for (const declaration of declarations) {
    const [n, isWhole] = [declaration >> 1, declaration & 1];
    if (ofLines[n] > isWhole) continue;
    ofLines[n] = 1 + isWhole;
    if (lines[n].startsWith("Ext32", 1)) declarations.push(2 * +lines[n].slice(7) + isWhole);
    const variable = lines[n].startsWith("Get") ? +lines[n].slice(6) : -1;
    if (variable < 0 || ofVariables[variable] > isWhole) continue;
    ofVariables[variable] = 1 + isWhole;
    for (const given of sets[variable] ?? []) declarations.push(2 * given + isWhole);
  }
  const LETTERS = ["", "N", "V"];
  for (let n = 0; n < lines.length; n++) {
    const at = !ofLines[n] ? 0 : lines[n].startsWith("Load ") ? 6 : lines[n].startsWith("Invoke") ? 8 : 0;
    if (at) lines[n] = lines[n].slice(0, at) + LETTERS[ofLines[n]] + lines[n].slice(at);
  }
  lines[1] = "Parameters " + [0, 1, 2, 3, 4, 5].map(n => "i" + LETTERS[ofVariables[n] ?? 0]).join(" ");
}
