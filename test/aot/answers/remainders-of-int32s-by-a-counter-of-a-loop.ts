// answers: without-library
// # remainders of an int32 by a counter that runs up to a square root, so that it is no int32 by its type: the division is one of 32 bits where the quotient is at least two
// # at both ends of int32, with divisors of zero, of both signs and beyond int32, with quotients of none, one and more, and beside the quotient
// # At the end the shell runs the same text itself: every answer is the same.
// # RUN: run-in-shell $SHELL
// # CHECK: 900 of 900 of 900
// # CHECK-NEXT: exited with 0
declare function report(value: unknown): void;
function text(value: number) { return Object.is(value, -0) ? "-0" : String(value); }
function firstDivisor(a: number) { const n = a | 0; if (n < 2) return n; for (let i = 2; i <= Math.sqrt(n); i++) if (n % i === 0) return i; return n; }
function fromZeroUp(a: number, from: number, to: number) { const n = a | 0; if (n < 0) return "negative"; let all = ""; for (let i = from | 0; i <= Math.sqrt(to * to); i++) { if (i < 0) continue; all += text(n % i) + " "; } return all; }
function ofAnySign(a: number, from: number, to: number) { const n = a | 0; let all = ""; for (let i = from | 0; i <= to; i++) all += text(n % i) + " "; return all; }
function besideQuotient(a: number, from: number, to: number) { const n = a | 0; if (n < 0) return "negative"; let all = ""; for (let i = from | 0; i <= Math.sqrt(to * to); i++) { if (i < 1) continue; const quotient = Math.floor(n / i); all += text(quotient * i + (n % i) - n) + "," + quotient + "," + text(n % i) + " "; } return all; }
function down(a: number, from: number, to: number) { const n = a | 0; let all = ""; for (let i = from | 0; i >= to; i--) all += text(n % i) + " "; return all; }
const dividends = [0, -0, 1, -1, 2, 3, -3, 5, 7, -7, 12, 97, 100, -100, 46339, 46340, 46341, 65535, 65536, 65537, 1073741823, 1073741824, 1073741825, 2147395600, 2147483629, 2147483646, 2147483647, -2147483647, -2147483648];
const starts = [0, 1, 2, 3, 46338, 65534, 715827881, 1073741822, 2147483643];
for (let i = 0; i < dividends.length; i++) { report(firstDivisor(dividends[i])); report(ofAnySign(dividends[i], -5, 5)); report(down(dividends[i], 4, -4)); report(down(dividends[i], -2147483645, -2147483648)); }
for (let i = 0; i < dividends.length; i++) for (let j = 0; j < starts.length; j++) { report(fromZeroUp(dividends[i], starts[j], starts[j] + 4)); report(besideQuotient(dividends[i], starts[j], starts[j] + 4)); report(ofAnySign(dividends[i], starts[j], starts[j] + 4)); }
report("end");
