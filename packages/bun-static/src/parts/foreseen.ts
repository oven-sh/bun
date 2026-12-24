// The functions that a recorded run has made from strings are compiled with the program. A text that is exactly one of those then gets
// that code, and any other goes to the evaluator as before. See static_tier/foreseen.h.
//
// They follow the program as they were written, so their source, the quotes of errors and the positions of frames are right.
// They are in parts of their own, which see none of the program's variables.
import { lastUpTo, Origins, OwnOrigins, UNWRITTEN } from "../origins";
import { Checked, parse } from "../parse";
import { children, contains, isClass, isFunction, type Node } from "../scope";
import { makeSloppy, resolveAlone } from "../sloppy";

/** In characters. One takes about three bytes of the executable. */
const MAX_TOTAL = 1 << 20;
export const MAKER = "__foreseen";
const OF_CONSTRUCTOR = /^(async )?function\*? anonymous\(/;
/** To the compiler these mean more than they do to the engine. */
const [DIRECTIVE, GLOBAL_NAME] = [/["']use (?!strict["'])|__slot_/, /^((eval|require|module|exports)$|__|\$)/];

interface Text {
  text: string;
  /** Where the body starts. With other arguments, the same text is an error. */
  opening: number;
  /** Where the functions end that have a null "caller". */
  sloppyEnds: number[];
  /** What a comment calls it. */
  name: string;
}
const HEAD = '() { "use sloppy"; return ';

/** Whether compiled code would take a shortcut there that a program could notice. The evaluator takes none. */
function isApproximated(n: Node, made: Node) {
  const { v, parent: p } = n;
  // Its name is no variable.
  if (v?.kind === "self") return n.isUse && v.fn === made.fn;
  if (v?.kind === "this") return v.fn.isSloppy && v.refs[0].node === n && p.operator === "instanceof";
  if (v && p.callee?.property?.name === "apply" && p.arguments[1] === n)
    return v.kind === "arguments" || v.fn.node.params?.at(-1)?.argument?.v === v;
  if (v?.kind === "arguments" && p.object === n)
    return p.computed ? !isNumeric(p.property) : p.property.name === "callee";
  // In parentheses, a variable does not give its name.
  if (n.type === "AssignmentExpression" || n.type === "AssignmentPattern")
    return n.left.name && n.left.start > n.start && (isFunction(n.right) || isClass(n.right));
  if (isClass(n))
    return [n.superClass, ...n.body.body.map((m: Node) => m.computed && m.key)].some(x => x && !isPath(x));
  return n.generator && n !== made;
}
const isPath = (n: Node): boolean => !!n.name || n.type === "Literal" || (!!n.property && children(n).every(isPath));
/** A number, or a counter. */
const isNumeric = ({ value, v }: Node) =>
  typeof value === "number" ||
  (typeof v?.refs === "object" &&
    contains(v.fn.node, d => d.id?.v === v && typeof d.init?.value === "number") &&
    v.refs.every(({ node }: { node: Node }) => !node.written || node.parent.type === "UpdateExpression"));

/** Undefined if the bundler would have to do something to it, or it is invalid. */
function examine(text: string): Text | undefined {
  if (!OF_CONSTRUCTOR.test(text) || DIRECTIVE.test(text) || text.includes(UNWRITTEN) || !text.isWellFormed()) return;
  const head = `function ${MAKER}${HEAD}`;
  const [source, sloppyEnds] = [head + text + "}", [] as number[]];
  const fits = (n: Node, made = n): boolean => {
    if (n.isUse && (n.v ? n.name === MAKER : GLOBAL_NAME.test(n.name) || n.written)) return false;
    if (isApproximated(n, made)) return false;
    // Each time that the text is evaluated, a template gets another object.
    if (/^(TaggedTemplate|Import)Expression/.test(n.type) || n.meta?.name === "import" || /using/.test(n.kind))
      return false;
    if (n.operator === "delete" && n.argument.type === "ChainExpression" && n.parent.type !== "ExpressionStatement")
      return false;
    if (n.static && isFunction(n.value ?? n) && !/^static [^\s/]/.test(source.substr(n.start, 8))) return false;
    if (/^Function/.test(n.type) && n.fn.isSloppy && !n.async && !n.generator && !n.parent.method)
      if (!/^[gs]et$/.test(n.parent.kind)) sloppyEnds.push(n.end - head.length);
    return children(n).every(child => fits(child, made));
  };
  let name = "";
  // As "skipLineComment" of the evaluator.
  function onComment(isBlock: boolean, comment: string) {
    const given = isBlock ? undefined : /^[#@] sourceURL=(.*)/.exec(comment)?.[1].trim();
    if (given !== undefined) name = /[ \t"']/.test(given) ? "" : given;
  }
  try {
    Checked.parse(source, { ecmaVersion: "latest", sourceType: "module", onComment });
    const program = resolveAlone(parse(source));
    const made = program.body[0].body.body.at(-1).argument;
    if (made?.type !== "FunctionExpression" || made.end - made.start !== text.length) return;
    if (fits(made) && !makeSloppy(program).length)
      return { text, opening: made.body.start - head.length, sloppyEnds, name };
  } catch (error) {
    if (error instanceof TypeError) throw error;
  }
}

export class Foreseen {
  /** "at" is where it is in the source. */
  texts: (Text & { maker: string; at: number })[] = [];
  /** What follows the program. */
  source = "";
  cuts: number[] = [];

  /** "start" is where the program ends. */
  constructor(
    wanted: string[],
    public start: number,
  ) {
    let room = MAX_TOTAL;
    for (const text of wanted) {
      const found = text.length <= room && examine(text);
      if (!found) continue;
      room -= text.length + 100;
      const maker = MAKER + this.texts.length;
      this.source ||= "\n;\n// generated.js\n";
      this.cuts.push(start + this.source.length);
      this.source += `function ${maker}${HEAD}`;
      this.texts.push({ ...found, maker, at: start + this.source.length });
      // That call never runs. It tells the solver that anything may have the function.
      this.source += `${text} }\n${MAKER}(${maker});\n`;
    }
  }
  /** Where their parts begin. */
  get from() {
    return this.cuts[0] ?? Infinity;
  }
}

/** Those of the program, and behind it those of the texts. The engine names the script for each of these. */
export class ForeseenOrigins extends Origins {
  constructor(
    private own: Origins,
    private foreseen: Foreseen,
    private script: string,
  ) {
    super("", { sources: [], sourcesContent: [], mappings: "" });
    this.commonJS = own.commonJS;
  }
  override prepare(edited: string, skipped?: number) {
    this.own.prepare(edited.slice(0, this.foreseen.start), skipped);
  }
  override asWritten(edited: string, skipped?: number) {
    return this.own.asWritten(edited.slice(0, this.foreseen.start), skipped) + this.foreseen.source;
  }
  override finder(edited: string, skipped?: number) {
    const { start, texts } = this.foreseen;
    const [find, starts] = [this.own.finder(edited.slice(0, start), skipped), texts.map(({ at }) => at)];
    const finders = texts.map(({ text }) => new OwnOrigins(text, ".").finder(text));
    const file = "file://" + encodeURI(this.script);
    return (position: number) => {
      if (position <= start) return find(position);
      const n = lastUpTo(starts, position);
      return n < 0 ? null : { ...finders[n](position - starts[n])!, file: texts[n].name || file };
    };
  }
}
