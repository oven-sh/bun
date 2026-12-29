// @bun
// CST6CDT, EST5EDT, MST7MDT and PST8PDT are Links in some releases of the IANA Time Zone
// Database (2024b) and Zones in others (2026e). ECMA-402 requires every Zone to be a primary
// time zone identifier, so they must be accepted whichever way the host's ICU data defines them.

function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error(`${message}: expected ${JSON.stringify(expected)} but got ${JSON.stringify(actual)}`);
}

function shouldThrow(func, errorType, message) {
    let error;
    try {
        func();
    } catch (e) {
        error = e;
    }
    if (!(error instanceof errorType))
        throw new Error(`${message}: expected ${errorType.name} but got ${error}`);
}

const icuVersion = typeof $vm !== "undefined" ? $vm.icuVersion() : 0;

const legacyZones = [
    // [id, linkedZone, January offset, July offset, local hour at 12:00 UTC in July, January getTimezoneOffset(), July getTimezoneOffset()]
    ["EST5EDT", "America/New_York", "-05:00", "-04:00", 8, 300, 240],
    ["CST6CDT", "America/Chicago", "-06:00", "-05:00", 7, 360, 300],
    ["MST7MDT", "America/Denver", "-07:00", "-06:00", 6, 420, 360],
    ["PST8PDT", "America/Los_Angeles", "-08:00", "-07:00", 5, 480, 420],
];

for (const [id, , winterOffset, summerOffset, summerHour] of legacyZones) {
    const dtf = new Intl.DateTimeFormat("en-US", { timeZone: id, hour: "numeric", hourCycle: "h23" });
    shouldBe(dtf.resolvedOptions().timeZone, id, `resolvedOptions().timeZone for ${id}`);
    shouldBe(new Intl.DateTimeFormat("en", { timeZone: id.toLowerCase() }).resolvedOptions().timeZone, id, `resolvedOptions().timeZone for ${id.toLowerCase()}`);
    shouldBe(Number(dtf.format(Date.UTC(2024, 6, 15, 12))), summerHour, `format() in ${id}`);

    shouldBe(new Temporal.ZonedDateTime(0n, id).timeZoneId, id, `new Temporal.ZonedDateTime(0n, "${id}").timeZoneId`);

    const summer = Temporal.ZonedDateTime.from(`2024-07-15T12:00:00${summerOffset}[${id}]`);
    shouldBe(summer.timeZoneId, id, `from(...[${id}]).timeZoneId`);
    shouldBe(summer.offset, summerOffset, `July offset in ${id}`);
    const winter = Temporal.ZonedDateTime.from(`2024-01-15T12:00:00[${id}]`);
    shouldBe(winter.offset, winterOffset, `January offset in ${id}`);
    shouldBe(Temporal.Instant.from("2024-07-15T12:00:00Z").toZonedDateTimeISO(id).hour, summerHour, `toZonedDateTimeISO("${id}").hour`);
}

// Other identifiers without a '/' keep working.
for (const id of ["CET", "EET", "MET", "WET", "EST", "MST", "HST", "UTC", "GMT"]) {
    shouldBe(new Intl.DateTimeFormat("en", { timeZone: id }).resolvedOptions().timeZone, id, `resolvedOptions().timeZone for ${id}`);
    shouldBe(new Temporal.ZonedDateTime(0n, id).timeZoneId, id, `new Temporal.ZonedDateTime(0n, "${id}").timeZoneId`);
}

// ICU-specific identifiers that are not in the IANA Time Zone Database are still rejected.
const nonIanaIds = new Set(["ACT", "AET", "IST", "PST", "VST", "SystemV/EST5EDT", "SystemV/PST8PDT"]);
for (const id of nonIanaIds) {
    shouldThrow(() => new Intl.DateTimeFormat("en", { timeZone: id }), RangeError, `Intl.DateTimeFormat with ${id}`);
    shouldThrow(() => new Temporal.ZonedDateTime(0n, id), RangeError, `new Temporal.ZonedDateTime(0n, "${id}")`);
}

// Every identifier without a '/' in Intl.supportedValuesOf is accepted and round-trips through
// Intl and Temporal (which ones appear depends on the tzdb release).
const ianaNamesWithoutSlash = new Set(["CET", "CST6CDT", "EET", "EST", "EST5EDT", "HST", "MET", "MST", "MST7MDT", "PST8PDT", "UTC", "WET"]);
for (const id of Intl.supportedValuesOf("timeZone")) {
    shouldBe(nonIanaIds.has(id), false, `Intl.supportedValuesOf("timeZone") excludes ${id}`);
    if (id.includes("/"))
        continue;
    if (icuVersion >= 78)
        shouldBe(ianaNamesWithoutSlash.has(id), true, `Intl.supportedValuesOf("timeZone") includes ${id}`);
    shouldBe(new Intl.DateTimeFormat("en", { timeZone: id }).resolvedOptions().timeZone, id, `resolvedOptions().timeZone for ${id}`);
    shouldBe(new Temporal.ZonedDateTime(0n, id).timeZoneId, id, `new Temporal.ZonedDateTime(0n, "${id}").timeZoneId`);
}

// Setting the host time zone to one of these identifiers must not silently fall back to UTC.
if (typeof $vm !== "undefined" && typeof setTimeout === "function") {
    const winterDate = new Date(Date.UTC(2024, 0, 15, 12));
    const summerDate = new Date(Date.UTC(2024, 6, 15, 12));
    function testHostTimeZone(index) {
        if (index === legacyZones.length)
            return;
        const [id, linkedZone, , , summerHour, winterOffsetMinutes, summerOffsetMinutes] = legacyZones[index];
        shouldBe($vm.setHostTimeZone(id), true, `setHostTimeZone("${id}")`);
        // Host time zone changes take effect on VM entry, so check on a fresh turn.
        setTimeout(() => {
            shouldBe(summerDate.getHours(), summerHour, `Date.getHours() in host TZ ${id}`);
            shouldBe(summerDate.getTimezoneOffset(), summerOffsetMinutes, `July Date.getTimezoneOffset() in host TZ ${id}`);
            shouldBe(winterDate.getTimezoneOffset(), winterOffsetMinutes, `January Date.getTimezoneOffset() in host TZ ${id}`);
            const hostId = Temporal.Now.timeZoneId();
            shouldBe(hostId === id || hostId === linkedZone, true, `Temporal.Now.timeZoneId() (${hostId}) is ${id} or ${linkedZone}`);
            if (icuVersion >= 78)
                shouldBe(new Temporal.ZonedDateTime(0n, hostId).equals(new Temporal.ZonedDateTime(0n, id)), true, `Temporal.Now.timeZoneId() (${hostId}) matches ${id}`);
            shouldBe(new Intl.DateTimeFormat().resolvedOptions().timeZone, hostId, `default DateTimeFormat timeZone matches Temporal.Now.timeZoneId() for ${id}`);
            testHostTimeZone(index + 1);
        }, 0);
    }
    testHostTimeZone(0);
}
