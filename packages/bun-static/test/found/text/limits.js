// Each of these backtracks beyond the limit of the tier's matchers, where Bun may still find a match.

import { opaque, see } from "./common.js";

const made = (source, flags = "") => new RegExp(opaque(source), flags);
const row = opaque("a").repeat(36);
see(() => /^(?:a?){36}(a{36})$/.exec(row));
see(() => made("A?".repeat(36) + "(?<rest>a{36})(x)?$", "im").exec("\u2019" + row + "\nb").groups);
see(() => made("^(?:" + "(a|\\w)".repeat(28) + "x|a+!)").exec(row + "!"));
see(() => /^(?:.*,){6}a[xy]|(ok)/.exec(opaque("a,").repeat(70) + "\nok"));
see(() => (opaque("<a> ").repeat(7000) + "\n\u2019</b>").search(/^<a>.*?<a>.*?<\/b>|<\/b>/u));
see(() => /(?:a?){36}a{36}[xy]|!/y.exec(row + "!"));
see(() => ("-".repeat(9000) + row.slice(8) + "-".repeat(9000)).search(made("a?".repeat(28) + "a{28}-")));
see(() => /^(?:(?:a{1,3}){1,5}){1,8}$/.test(row + "!"));
