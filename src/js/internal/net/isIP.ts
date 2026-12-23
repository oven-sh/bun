const v4Seg = "(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])";
const v4Str = `(?:${v4Seg}\\.){3}${v4Seg}`;
var IPv4Reg: RegExp | undefined;

const v6Seg = "(?:[0-9a-fA-F]{1,4})";
var IPv6Reg: RegExp | undefined;

// Whatever is no string is no address: `test` reads it as text.
function isIPv4(s: string | null | undefined) {
  return (IPv4Reg ??= new RegExp(`^${v4Str}$`)).test(s!);
}

function isIPv6(s: string | null | undefined) {
  return (IPv6Reg ??= new RegExp(
    "^(?:" +
      `(?:${v6Seg}:){7}(?:${v6Seg}|:)|` +
      `(?:${v6Seg}:){6}(?:${v4Str}|:${v6Seg}|:)|` +
      `(?:${v6Seg}:){5}(?::${v4Str}|(?::${v6Seg}){1,2}|:)|` +
      `(?:${v6Seg}:){4}(?:(?::${v6Seg}){0,1}:${v4Str}|(?::${v6Seg}){1,3}|:)|` +
      `(?:${v6Seg}:){3}(?:(?::${v6Seg}){0,2}:${v4Str}|(?::${v6Seg}){1,4}|:)|` +
      `(?:${v6Seg}:){2}(?:(?::${v6Seg}){0,3}:${v4Str}|(?::${v6Seg}){1,5}|:)|` +
      `(?:${v6Seg}:){1}(?:(?::${v6Seg}){0,4}:${v4Str}|(?::${v6Seg}){1,6}|:)|` +
      `(?::(?:(?::${v6Seg}){0,5}:${v4Str}|(?::${v6Seg}){1,7}|:))` +
      ")(?:%[0-9a-zA-Z-.:]{1,})?$",
  )).test(s!);
}

function isIP(s: string | null | undefined): 0 | 4 | 6 {
  if (isIPv4(s)) return 4;
  if (isIPv6(s)) return 6;
  return 0;
}

const StringPrototypeCharCodeAt = String.prototype.charCodeAt;
const StringPrototypeIndexOf = String.prototype.indexOf;
const StringPrototypeSlice = String.prototype.slice;

/** `address` without the `%zone` that a socket prints after a link-local address. What is no text stays as it is. */
function withoutZone<T>(address: T): T {
  if (typeof address !== "string") return address;
  const zone = StringPrototypeIndexOf.$call(address, "%");
  return zone === -1 ? address : (StringPrototypeSlice.$call(address, 0, zone) as T);
}

/** Whether `address` is the text of a link-local address (fe80::/10) with no `%zone`. Node.js prints such an address of a socket with its zone. */
function lacksZone(address: unknown): address is string {
  if (typeof address !== "string" || StringPrototypeCharCodeAt.$call(address, 0) !== 102) return false;
  // "fe8", "fe9", "fea" or "feb", then one more digit and ":".
  const third = StringPrototypeCharCodeAt.$call(address, 2);
  return (
    StringPrototypeCharCodeAt.$call(address, 1) === 101 &&
    (third === 56 || third === 57 || third === 97 || third === 98) &&
    StringPrototypeCharCodeAt.$call(address, 4) === 58 &&
    StringPrototypeIndexOf.$call(address, "%") === -1
  );
}

export default {
  isIPv4,
  isIPv6,
  isIP,
  withoutZone,
  lacksZone,
};
