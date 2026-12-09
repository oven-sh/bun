function isMadeOf(s: string, allowed: string): boolean {
  for (let i = 0; i < s.length; i++) if (!allowed.includes(s[i])) return false;
  return s.length > 0;
}

const DIGITS = "0123456789", LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function isIPv4<T>(x: T): boolean {
  const parts = $textOf(x).split(".");
  return parts.length === 4 && parts.every(it => isMadeOf(it, DIGITS) && it.length <= 3 && (it.length === 1 || it[0] !== "0") && parseInt(it) < 256);
}

export function isIPv6<T>(x: T): boolean {
  const all = $textOf(x), zone = all.indexOf("%"), halves = (zone < 0 ? all : all.slice(0, zone)).split("::");
  if (halves.length > 2 || (zone >= 0 && !isMadeOf(all.slice(zone + 1), DIGITS + LETTERS + "-.:"))) return false;
  const groups = halves.flatMap(half => (half === "" ? [] : half.split(":"))), endsSo = halves.at(-1) !== "" && isIPv4(groups.at(-1) ?? "");
  const count = groups.length + (endsSo ? 1 : 0);
  return (halves.length === 2 ? count < 8 : count === 8) && groups.slice(0, endsSo ? -1 : groups.length).every(it => it.length <= 4 && isMadeOf(it, DIGITS + "abcdefABCDEF"));
}

export function isIP<T>(x: T): number {
  return isIPv4(x) ? 4 : isIPv6(x) ? 6 : 0;
}
