import { Parser, type Options } from "acorn";
import { lastUpTo } from "./origins";
import type { Node } from "./scope";

/** Acorn misreads the slashes of `a?.in / 2`, and of `yield /a/` in a method or an async function. */
export const Checked = Parser.extend(
  Base =>
    class extends (Base as any) {
      readToken_slash() {
        const { input, lastTokStart: at, type, value } = this;
        if (type.keyword || type.label === "name") {
          if (input[at - 1] === "." && input[at - 2] !== ".") this.exprAllowed = false;
          else if (value === "yield" ? this.inGenerator : value === "await" && this.inAsync) this.exprAllowed = true;
        }
        return super.readToken_slash();
      }
    } as any,
);
/** Bun has checked the declarations, and acorn takes quadratic time to. */
const Unchecked = Checked.extend(
  Base =>
    class extends Base {
      // A bundle is a module with sloppy functions in it.
      strict = false;
      declareName() {}
      checkUnreserved() {}
      checkLocalExport() {}
    } as any,
);

/** The top-level statements in a range, one at a time, with their positions in the whole. */
export function* statementsOf(source: string, from = 0, to = source.length): Generator<Node> {
  const parser = new (Unchecked as any)(
    { ecmaVersion: "latest", sourceType: "module", allowReturnOutsideFunction: true },
    source,
  );
  // It has skipped a hashbang.
  parser.pos = Math.max(parser.pos, from);
  for (parser.nextToken(); parser.start < to;) yield parser.parseStatement(null, true, Object.create(null));
}

/** Throws unless there is one at the position. It reads no more than "length" characters. */
export function expressionAt(source: string, at: number, length: number): Node {
  const parser = new (Unchecked as any)({ ecmaVersion: "latest", sourceType: "module" }, source.slice(0, at + length));
  parser.pos = at;
  return (parser.nextToken(), parser.parseMaybeAssign());
}

export const parse = (source: string, options: Partial<Options> = {}): Node =>
  Unchecked.parse(source, { ecmaVersion: "latest", sourceType: "module", ...options });

/** Tells whether the text of a node has a match, so that a walk can leave out most of a large tree. */
export function mentions(source: string, pattern: RegExp) {
  const found = Array.from(source.matchAll(pattern), match => match.index);
  return (n: Node) => found[lastUpTo(found, n.end - 1)] >= n.start;
}
