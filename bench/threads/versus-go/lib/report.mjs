const median = numbers => numbers.toSorted((a, b) => a - b)[(numbers.length - 1) >> 1];
const number = value => value.toFixed(value < 0.995 ? 2 : value < 19.95 ? 1 : 0);
const ratio = (a, b) => (a && b ? `${a < 2 * b ? (a / b).toFixed(2) : number(a / b)}x` : "-");

export const isDisturbed = run => run.available < 0.85 * run.cores;

function summarize(runs) {
  if (runs.length === 0) return undefined;
  if (runs.some(run => run.error)) return { text: "FAILED" };
  if (runs[0].unsupported) return { text: "unsupported" };
  const quiet = runs.filter(run => !isDisturbed(run));
  const isQuiet = quiet.length >= Math.min(3, runs.length);
  const counted = (isQuiet ? quiet : runs).toSorted((a, b) => a.ms - b.ms);
  const times = counted.map(run => run.ms);
  const used = isQuiet ? counted : [counted[0]];
  const ms = median(used.map(run => run.ms));
  const range = times.length > 1 ? ` (${number(times[0])}-${number(times.at(-1))})` : "";
  return {
    text: number(ms) + (isQuiet ? "" : "*") + range,
    isReliable: quiet.length >= 3,
    neededSpeedup: runs[0].mustScale && runs[0].cores > 1 ? Math.min(2, 0.7 * runs[0].cores) : 0,
    ms,
    fastest: times[0],
    slowest: times.at(-1),
    cpu: median(used.map(run => run.user + run.system)),
    rss: median(counted.map(run => run.rss)),
    rssFile: median(counted.map(run => run.rssFile)),
    available: median(used.map(run => run.available)),
  };
}

/** The time of `js` over that of the faster Go, its memory over that of the smaller Go, and who won. */
function compare(js, serial, ...rivals) {
  const go = rivals.filter(cell => cell?.ms);
  if (!js || go.length === 0) return ["-", "-", "-"];
  if (!js.ms) return ["-", "-", "lost"];
  const least = key => Math.min(...go.map(cell => cell[key]));
  let verdict = "within noise";
  if (js.fastest > least("slowest")) verdict = "lost";
  else if (js.neededSpeedup && !serial?.ms) verdict = "needs the serial variant";
  else if (js.neededSpeedup && serial.ms < js.neededSpeedup * js.ms) verdict = "lost: not parallel";
  else if (js.rss >= least("rss")) verdict = "lost on memory";
  else if (js.slowest < least("fastest")) verdict = "WON";
  const isReliable = [js, ...rivals].every(cell => cell?.isReliable);
  return [ratio(js.ms, least("ms")), ratio(js.rss, least("rss")), verdict + (isReliable ? "" : "?")];
}

function printTable(title, head, rows) {
  const widths = head.map((_, i) => Math.max(...[head, ...rows].map(row => row[i].length)));
  const line = row =>
    `| ${row.map((text, i) => (i ? text.padStart(widths[i]) : text.padEnd(widths[i]))).join(" | ")} |`;
  console.log(`\n${title}\n\n${[head, widths.map(width => "-".repeat(width)), ...rows].map(line).join("\n")}`);
}

export function printReport(runs) {
  const distinct = pick => [...new Set(runs.map(pick))].filter(Boolean);
  const names = distinct(run => run.name);
  const cell = (name, variant, cores) =>
    summarize(runs.filter(run => run.name === name && run.variant === variant && run.cores === cores));
  const serialOf = {
    go: "go-serial",
    tuned: "tuned-serial",
    threads: "serial",
    workers: "serial",
    rust: "rust-serial",
  };

  function printTables(title, cores, labels) {
    const variants = Object.keys(labels);
    const rows = names
      .map(name => [name, variants.map(variant => cell(name, variant, cores))])
      .filter(([, cells]) => cells.some(Boolean));
    if (rows.length === 0) return;
    printTable(
      `${title}: wall ms`,
      ["", ...Object.values(labels), "time / Rust", "time / best Go", "RSS / best Go", "verdict"],
      rows.map(([name, cells]) => [
        name,
        ...cells.map(cell => cell?.text ?? "-"),
        ratio(cells[2]?.ms, cells.at(-1)?.ms),
        ...compare(cells[2], cell(name, "serial", 1), cells[0], cells[1]),
      ]),
    );
    const speedup = (name, parallel, i) => ratio(cell(name, serialOf[variants[i]], 1)?.ms, parallel?.ms);
    printTable(
      `${title}: ${Object.values(labels).join(" / ")}`,
      [
        "",
        ...(labels.go ? ["speedup over own serial"] : []),
        "CPU ms",
        "peak RSS MB",
        "of which files",
        "cores available",
      ],
      rows.map(([name, cells]) => [
        name,
        ...(labels.go ? [cells.map((cell, i) => speedup(name, cell, i)).join(" / ")] : []),
        ...["cpu", "rss", "rssFile", "available"].map(key =>
          cells.map(cell => (cell?.ms ? number(cell[key]) : "-")).join(" / "),
        ),
      ]),
    );
  }

  printTables("Serial", 1, { "go-serial": "Go", "tuned-serial": "tuned Go", "serial": "JS", "rust-serial": "Rust" });
  const labels = { go: "Go", tuned: "tuned Go", threads: "Threads", workers: "Workers", rust: "Rust" };
  for (const cores of distinct(run => run.cores).sort((a, b) => a - b))
    printTables(cores === 1 ? "1 core" : `${cores} cores`, cores, labels);

  console.log();
  const remark = run => run.error ?? run.unsupported ?? run.note;
  for (const text of distinct(run => remark(run) && `- ${run.name}, ${run.variant}: ${remark(run)}`)) console.log(text);
  for (const text of distinct(run => run.setup)) console.log(`- ${text}`);
  const loads = runs.map(run => run.load);
  console.log(
    `- Load average ${number(median(loads))} (${number(Math.min(...loads))}-${number(Math.max(...loads))}).`,
    `Other processes disturbed ${runs.filter(isDisturbed).length} of ${runs.length} runs.`,
    "A time is the median of the undisturbed runs, or the fastest run (*) where there were too few.",
    "A verdict with ? has fewer than three undisturbed runs of JS or of either Go.",
  );
}
