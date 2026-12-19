import { opaque, see } from "./common.js";

const made = () => new Intl.DateTimeFormat(opaque("en"), { hour: "numeric" });
const before = made();
process.env.TZ = "Asia/Kolkata";
for (const format of [before, made()]) see(() => [format.format(1e12), format.resolvedOptions().timeZone]);

// The first local day begins before the first time.
see(() => new Intl.DateTimeFormat(opaque("en"), { timeZone: "Etc/GMT+5" }).format(-8.64e15));
