// Fills in the expected results of cases.json.gz from the Bun that runs this script:
//
//   bun record.ts [--accept] [new-cases.json]
//
// The results in the repository come from the last Bun that read archives with libarchive (1.4.4).
// Sparse files have been held to their size since. It passed over the CRC-16 of a gzip header, and the
// archives that have one were given the right one later. What extract() makes of an entry (permissions, counts,
// symlinks, what a failure leaves) was recorded again when tarballs got the rules of zip archives. Hard
// links were recorded when Bun.Archive began to make them, with the cases that have one to a file.
import { tempDir } from "harness";
import { join } from "node:path";
import { loadCases, observeExtract, observeFiles, recordArguments, type Case } from "./observe";

const fixture = join(import.meta.dir, "cases.json.gz");
const [newCases] = recordArguments();
const cases: Case[] = newCases ? await Bun.file(newCases).json() : await loadCases<Case>(fixture);

process.umask(0o022);
using dir = tempDir("archive-golden", {});
const recorded: Case[] = [];
for (const [index, { data, mac, win }] of cases.entries()) {
  const archive = Buffer.from(data, "base64");
  recorded.push({
    data,
    mac,
    win,
    files: await observeFiles(archive),
    extract: await observeExtract(archive, join(String(dir), String(index))),
  });
}
await Bun.write(fixture, Bun.gzipSync(Buffer.from(JSON.stringify(recorded)), { level: 9 }));
console.log(`recorded ${recorded.length} cases with Bun ${Bun.version}`);
