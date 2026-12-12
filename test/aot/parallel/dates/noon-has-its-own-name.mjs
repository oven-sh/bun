// Cherokee has one day period before noon and one after it, like AM and PM, and a third for exactly noon.
const formatter = new Intl.DateTimeFormat("chr", { timeZone: "UTC", dayPeriod: "long", hour: "numeric", minute: "numeric" });
const noon = 12 * 3600_000;
for (const time of [0, noon - 1, noon, noon + 1000, noon + 60_000]) {
  console.log(formatter.format(time));
  console.log(new Date(time).toLocaleTimeString("chr", { timeZone: "UTC", dayPeriod: "long", hour: "numeric", minute: "numeric" }));
}
