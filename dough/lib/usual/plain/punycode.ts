"use dough";
const MESSAGES = { overflow: "Overflow: input needs wider integers to process", basic: "Illegal input >= 0x80 (not a basic code point)", input: "Invalid input" };

function adapt(delta, count, isFirst) {
  let k = 0;
  delta = isFirst ? Math.floor(delta / 700) : delta >> 1;
  for (delta += Math.floor(delta / count); delta > 455; k += 36) delta = Math.floor(delta / 35);
  return k + Math.floor((36 * delta) / (delta + 38));
}

const limit = (k, bias) => Math.min(Math.max(k - bias, 1), 26), digit = n => String.fromCharCode(n + (n < 26 ? 97 : 22));

export const version = "2.1.0";
export const ucs2 = { decode: text => [...text].map(c => c.codePointAt(0)), encode: points => String.fromCodePoint(...points) };

export function encode(text) {
  const points = ucs2.decode(text), basic = points.filter(c => c < 128);
  let out = ucs2.encode(basic) + (basic.length > 0 ? "-" : ""), n = 128, delta = 0, bias = 72;
  for (let handled = basic.length; handled < points.length; delta++, n++) {
    const next = Math.min(...points.filter(c => c >= n));
    delta += (next - n) * (handled + 1);
    n = next;
    for (const c of points) {
      if (c < n) delta++;
      if (delta > 2147483647) throw new RangeError(MESSAGES.overflow);
      if (c !== n) continue;
      let q = delta;
      for (let k = 36, t; q >= (t = limit(k, bias)); k += 36) (out += digit(t + ((q - t) % (36 - t)))), (q = Math.floor((q - t) / (36 - t)));
      out += digit(q);
      bias = adapt(delta, handled + 1, handled === basic.length);
      delta = 0;
      handled++;
    }
  }
  return out;
}

export function decode(text) {
  const end = Math.max(text.lastIndexOf("-"), 0), out = [];
  let n = 128, i = 0, bias = 72;
  for (let at = 0; at < end; at++) {
    if (text.charCodeAt(at) >= 128) throw new RangeError(MESSAGES.basic);
    out.push(text.charCodeAt(at));
  }
  for (let at = end > 0 ? end + 1 : 0; at < text.length; ) {
    const old = i;
    for (let w = 1, k = 36; ; k += 36) {
      const c = text.charCodeAt(at++), d = c >= 48 && c < 58 ? c - 22 : c >= 65 && c < 91 ? c - 65 : c >= 97 && c < 123 ? c - 97 : -1, t = limit(k, bias);
      if (d < 0) throw new RangeError(MESSAGES.input);
      i += d * w;
      if (i > 2147483647) throw new RangeError(MESSAGES.overflow);
      if (d < t) break;
      w *= 36 - t;
    }
    bias = adapt(i - old, out.length + 1, old === 0);
    n += Math.floor(i / (out.length + 1));
    i %= out.length + 1;
    out.splice(i++, 0, n);
  }
  return ucs2.encode(out);
}

function byLabel(domain, change) {
  const parts = domain.split("@"), host = parts.length > 1 ? parts[1] : domain;
  return (parts.length > 1 ? parts[0] + "@" : "") + host.split(/[.\u3002\uff0e\uff61]/).map(change).join(".");
}

export function toASCII(domain) {
  return byLabel(domain, label => (/[^\0-\x7f]/.test(label) ? "xn--" + encode(label) : label));
}

export function toUnicode(domain) {
  return byLabel(domain, label => (label.startsWith("xn--") ? decode(label.slice(4).toLowerCase()) : label));
}
