// Long texts that both sides have dropped by the time that malloc collects.

let sum = 0;
for (let n = 0; n < 100 * process.argv.length; n++) {
  sum += Bun.stringWidth(`${n} `.repeat(20_000), { countAnsiEscapeCodes: true });
  sum += new Blob([new Uint8Array(4e6)]).size;
}
console.log(sum);
