"use dough";
import { F, K, Node, SyntaxErr, T } from "./ast.ts";
import { D } from "./binder.ts";
import { Ctx, isStrictReserved } from "./parser-base.ts";
import { JSX_HELPERS } from "./parser-jsx.ts";
import { StatementParser } from "./parser-stmt.ts";
import { Syntax, Text, W } from "./text.ts";

/** Nothing of it is left when the types are gone. */
export function isTypeOnly(s: Node): boolean {
  const d = (s.kind === K.ExportDecl || s.kind === K.ExportDefault) && s.a!.kind > K.Program ? s.a! : s;
  return (
    s.has(F.TypeOnly) ||
    d.has(F.Declare) ||
    d.kind === K.TypeAlias ||
    d.kind === K.Interface ||
    (d.kind === K.FuncDecl && d.a!.has(F.Declare))
  );
}

export function eachName(n: Node, visit: (name: Node) => void): void {
  const work = [n];
  while (work.length > 0) {
    const p = work.pop()!;
    if (p.kind === K.Ident) visit(p);
    else if (p.kind === K.Prop) work.push(p.b!);
    else if (p.kind === K.ArrayPat || p.kind === K.ObjectPat || p.kind === K.Var)
      for (let i = p.list.length - 1; i >= 0; i--) work.push(p.list[i]);
    else if (p.a !== null) work.push(p.a);
  }
}

const AFTER_EXPORT = "Expected a ';' following a targeted export declaration.";

export class Parser extends StatementParser {
  /** The parameter of the namespace whose body this is, or "". */
  private namespace = "";

  program(ctx: i32): Node {
    const n = new Node(K.Program, 0);
    this.ctx = this.isModule ? ctx | Ctx.Strict | Ctx.Async | Ctx.TopLevel : ctx;
    this.isEvaluatedInField = this.in(Ctx.ClassInit);
    if ((this.text.syntax & Syntax.Jsx) !== 0) this.readPragmas();
    this.lx.next();
    this.directives(n);
    this.binder.enter();
    while (this.lx.tok !== T.EOF) {
      if (this.tok() === T.RBrace || this.tok() === T.Case || this.tok() === T.Default) this.fail("Parser error");
      this.isAtTopOfFunction = !this.isModule;
      this.statementInto(n, true);
    }
    if (this.text.jsx.used !== 0) this.importJsxHelpers(n);
    if (this.in(Ctx.Strict)) n.flags |= F.Strict;
    n.end = this.lx.len;
    this.text.isChecked = true;
    return n;
  }

  /** The two parts of a function that `Function` puts together each have to stand on their own. */
  dynamicFunction(endOfParameters: i32): Node {
    try {
      const n = this.program(0);
      const f = n.list.length === 1 ? n.list[0].a : null;
      if (f !== null && f.kind === K.Func && f.pos === 1 && f.end === n.end - 1 && f.a!.pos === endOfParameters + 2) return n;
    } catch (e) {
      if (!(e instanceof SyntaxErr)) throw e;
    }
    this.refuseParts(endOfParameters);
  }

  private required(name: string, at: Node): Node {
    return this.callOf(this.dotted("require", at), [this.made(K.Str, at, name, null, null)]);
  }

  private constant(target: Node, value: Node): Node {
    const n = this.made(K.Var, value, "", null, null);
    n.op = T.Const;
    n.list.push(this.made(K.Decl, value, "", target, value));
    return n;
  }

  private importJsxHelpers(program: Node): void {
    const jsx = this.text.jsx;
    const at = new Node(K.Empty, 0);
    for (const [i, name] of JSX_HELPERS.entries()) {
      if ((jsx.used & (1 << i)) === 0) continue;
      const from = jsx.importSource + (name === "createElement" ? "" : jsx.isDevelopment ? "/jsx-dev-runtime" : "/jsx-runtime");
      let s = this.made(K.Import, at, from, null, null);
      s.list.push(this.made(K.ImportSpec, at, name, null, null));
      s.list[0].raw = "%" + name;
      if (!this.isModule)
        s = this.constant(this.made(K.Ident, at, "%" + name, null, null), this.made(K.Dot, at, name, this.required(from, at), null));
      program.list.unshift(s);
    }
  }

  // ── modules ──

  private moduleName(): string {
    if (this.lx.tok !== T.Str) return this.anyName();
    const s = this.lx.str;
    if (!s.isWellFormed()) this.unexpected("Expected a well-formed-unicode string for the module export name.");
    this.lx.next();
    return s;
  }

  private attributes(): Node {
    const n = this.node(K.Object);
    this.expect(T.LBrace);
    while (!this.eat(T.RBrace)) {
      const at = this.lx.start;
      if (this.tok() !== T.Str && !this.isNameOrKeyword()) this.unexpected("Expected an attribute key.");
      const key = this.moduleName();
      if (n.list.some(p => p.a!.str === key)) this.unexpectedAt(at, "A duplicate key for import attributes '" + key + "'.");
      this.expect(T.Colon, "Expected ':' after attribute key.");
      if (this.tok() !== T.Str) this.unexpected("Expected an attribute value.");
      n.list.push(this.propertyOf(key, this.primary()));
      if (this.tok() !== T.RBrace) this.expect(T.Comma);
    }
    return this.done(n);
  }

  private source(n: Node): Node {
    if (this.lx.tok !== T.Str) this.unexpected("Imported modules names must be string literals.");
    n.str = this.primary().str;
    const isOldForm = this.tok() === T.Name && this.lx.str === "assert" && !this.lx.nl && (this.text.syntax & Syntax.Relaxed) !== 0;
    if (this.eat(T.With) || (isOldForm && this.eat(T.Name))) n.a = this.attributes();
    this.semi(n.kind === K.Import ? "Expected a ';' following a targeted import declaration." : AFTER_EXPORT);
    return this.done(n);
  }

  private importSpec(into: Node, imported: string, flags: i32): void {
    const s = this.node(K.ImportSpec);
    s.str = imported;
    s.flags = flags;
    if (this.tok() >= T.Break) this.fail("Cannot use keyword as imported binding name.");
    if (this.tok() !== T.Name) this.unexpected("Expected a variable name for the import declaration.");
    s.raw = this.bindingName(this.ts ? D.Nothing : D.Lexical, "import").str;
    into.list.push(this.done(s));
  }

  /** In `{ type a }`, `{ type as }` and `{ type as as a }` it is a modifier, in `{ type as a }` a name. */
  private eatTypeModifier(): i32 {
    if (!this.ts || !this.isWord(W.Type)) return 0;
    const isModifier = this.looksAhead(() => {
      if (!this.eatWord(W.As)) return this.tok() !== T.Comma && this.tok() !== T.RBrace;
      if (this.eatWord(W.As)) return this.tok() !== T.Comma && this.tok() !== T.RBrace;
      return this.tok() === T.Comma || this.tok() === T.RBrace;
    });
    if (isModifier) this.lx.next();
    return isModifier ? F.TypeOnly : 0;
  }

  /** The current word says something about the import, and is not what it is imported as. */
  private qualifiesImport(): boolean {
    return this.looksAhead(
      () => this.tok() === T.LBrace || this.tok() === T.Star || (this.tok() === T.Name && !(this.eatWord(W.From) && this.tok() === T.Str)),
    );
  }

  /** `import a = require("b")`, `import a = b.c` */
  private importEquals(flags: i32): Node {
    const name = this.bindingName(D.Mergeable);
    this.expect(T.Assign);
    const isRequire = this.isWord(W.Require) && this.peek() === T.LParen;
    const n = this.constant(name, this.leftHandSide());
    n.flags = (flags !== 0 ? F.Declare : 0) | (isRequire ? 0 : F.Optional);
    this.semi();
    return n;
  }

  private importDeclaration(): Node {
    const n = this.simple(K.Import);
    if (this.tok() === T.Str) return this.source(n);
    if (this.ts && this.isWord(W.Type) && this.qualifiesImport()) {
      this.lx.next();
      n.flags |= F.TypeOnly;
    } else if ((this.isWord(W.Defer) || this.isWord(W.Source)) && this.qualifiesImport()) {
      n.raw = this.anyName();
      if (this.tok() !== (n.raw === "defer" ? T.Star : T.Name)) this.unexpected();
    }
    if (this.ts && this.tok() === T.Name && this.peek() === T.Assign) return this.importEquals(n.flags);
    const hasDefault = this.tok() === T.Name;
    if (hasDefault) this.importSpec(n, "default", 0);
    if (!hasDefault || (n.raw === "" && this.eat(T.Comma))) {
      this.text.isDoubtful ||= hasDefault && n.has(F.TypeOnly);
      if (this.eat(T.Star)) {
        this.expectWord(W.As, "Expected 'as' before imported binding name.");
        this.importSpec(n, "*", F.Star);
      } else {
        this.namedImports(n);
      }
    }
    this.expectWord(W.From, "Expected 'from' before imported module name.");
    return this.source(n);
  }

  private namedImports(n: Node): void {
    this.expect(T.LBrace, "Expected namespace import or import list.");
    while (!this.eat(T.RBrace)) {
      const flags = this.eatTypeModifier();
      const isRenamed = this.looksAhead(() => this.isWord(W.As));
      const name = isRenamed ? this.moduleName() : this.lx.str;
      if (isRenamed) this.lx.next();
      else if (this.tok() === T.Str) this.unexpectedAt(this.lx.pos, "Expected 'as' after the module export name string.");
      this.importSpec(n, name, flags);
      if (this.tok() !== T.RBrace) this.expect(T.Comma, "Expected '}' to end an import list.");
    }
  }

  private namedExports(n: Node): Node {
    n.kind = K.ExportNamed;
    let withoutFrom = "";
    while (!this.eat(T.RBrace)) {
      const s = this.node(K.ExportSpec);
      s.flags = this.eatTypeModifier();
      if (this.tok() === T.Str) withoutFrom = "Cannot use module export names if they reference variable names in the current module.";
      else if (this.tok() !== T.Name || isStrictReserved(this.lx.id) || this.lx.id === W.Await)
        withoutFrom = "Cannot use keyword as exported variable name.";
      s.str = this.moduleName();
      s.raw = this.eatWord(W.As) ? this.moduleName() : s.str;
      n.list.push(this.done(s));
      if (this.tok() !== T.RBrace) this.expect(T.Comma, "Expected '}' to end an export list.");
    }
    if (this.eatWord(W.From)) {
      n.flags |= n.list.length > 0 && n.list.every(s => s.has(F.TypeOnly)) ? F.From | F.TypeOnly : F.From;
      return this.source(n);
    }
    if (withoutFrom !== "") this.failAt(withoutFrom, n);
    this.semi(AFTER_EXPORT);
    return this.done(n);
  }

  private defaultExport(n: Node): Node {
    n.kind = K.ExportDefault;
    if (this.tok() === T.Function || (this.isWord(W.Async) && this.peekSameLine() === T.Function)) {
      n.a = this.functionDeclaration(this.kindOfFunction(false), true);
    } else if (this.tok() === T.Class || this.tok() === T.At || (this.ts && this.isWord(W.Abstract) && this.peekSameLine() === T.Class)) {
      n.a = this.classDeclaration(true);
    } else {
      n.a = this.ts && this.isWord(W.Interface) ? this.typeDeclaration() : null;
      if (n.a !== null) return this.done(n);
      n.a = this.assignment();
      this.semi(AFTER_EXPORT);
    }
    return this.done(n);
  }

  private erased(at: Node): Node {
    const n = this.done(this.made(K.Empty, at, "", null, null));
    n.flags = F.Declare;
    return n;
  }

  private exportDeclaration(): Node {
    const n = this.simple(K.ExportDecl);
    if (this.ts && this.isWord(W.Type) && (this.peek() === T.LBrace || this.peek() === T.Star)) {
      this.lx.next();
      n.flags |= F.TypeOnly;
    }
    if (this.eat(T.Star)) {
      n.kind = K.ExportAll;
      if (this.eatWord(W.As)) {
        n.raw = this.moduleName();
        n.flags |= F.Shorthand;
      }
      this.expectWord(W.From, "Expected 'from' before exported module name.");
      return this.source(n);
    }
    if (this.eat(T.LBrace)) return this.namedExports(n);
    if (this.eat(T.Default)) return this.defaultExport(n);
    if (this.ts && this.eat(T.Assign)) {
      const s = this.made(K.Expr, n, "", this.assignmentOf(this.dotted("module.exports", n), this.assignment()), null);
      this.semi();
      return this.done(s);
    }
    if (this.ts && this.eatWord(W.As)) {
      this.expectWord(W.Namespace);
      this.dottedName();
      this.semi();
      return this.erased(n);
    }
    const s = this.statement(true, true);
    const isDeclaration =
      (s.kind === K.Var && s.op !== T.Using) ||
      s.kind === K.FuncDecl ||
      s.kind === K.ClassDecl ||
      s.kind >= K.TypeAlias ||
      s.has(F.Declare);
    if (!isDeclaration) this.unexpectedAt(s.pos, "Expected either a declaration or a variable statement.");
    if (s.kind === K.Var) s.flags &= ~F.Optional;
    n.a = s;
    return this.done(n);
  }

  importOrExport(topLevel: boolean): Node {
    const isRefused = !topLevel || (!this.isModule && !this.ts);
    if (isRefused && this.tok() === T.Import) this.unexpectedAt(this.lx.pos, "import call expects one or two arguments.");
    if (isRefused) this.unexpected();
    return this.tok() === T.Import ? this.importDeclaration() : this.exportDeclaration();
  }

  // ── TypeScript ──

  private namedType(kind: K): Node {
    const n = this.simple(kind);
    n.str = this.anyName();
    if (this.tok() === T.Lt) this.typeParameters(n);
    return n;
  }

  private ambient(): Node {
    const at = this.simple(K.Empty);
    const d = this.within(this.ctx | Ctx.Ambient, () => this.statement(true, false));
    d.flags |= F.Declare;
    d.pos = at.pos;
    return d;
  }

  typeDeclaration(): Node | null {
    const id = this.lx.id;
    if (id !== W.Interface && (id < W.Type || id > W.Global)) return null;
    const next = this.peekSameLine();
    if (id === W.Global && next === T.LBrace && this.in(Ctx.Ambient)) return this.namespaceDeclaration();
    if (id === W.Type && next === T.Name) {
      const n = this.namedType(K.TypeAlias);
      this.expect(T.Assign);
      n.a = this.type();
      this.semi();
      return this.done(n);
    }
    if (id === W.Interface && next === T.Name) {
      const n = this.namedType(K.Interface);
      if (this.eat(T.Extends)) {
        do n.more().list2.push(this.type());
        while (this.eat(T.Comma));
      }
      this.typeMembers(n);
      return this.done(n);
    }
    if (id === W.Abstract && next === T.Class) return this.classDeclaration(false);
    if (id === W.Declare && (next === T.Name || (next >= T.Break && next !== T.In && next !== T.Instanceof))) return this.ambient();
    if ((id === W.Namespace || id === W.Module) && (next === T.Name || (next === T.Str && id === W.Module))) {
      this.lx.next();
      return this.namespaceDeclaration();
    }
    return null;
  }

  enumDeclaration(flags: i32): Node {
    const n = this.simple(K.Enum);
    n.flags |= flags;
    n.str = this.bindingName(D.Mergeable).str;
    this.expect(T.LBrace);
    this.binder.open(false);
    while (!this.eat(T.RBrace)) {
      const m = this.node(K.EnumMember);
      if (this.tok() === T.Name) this.declare(this.nameNode(), D.Lexical);
      const isBracketed = this.eat(T.LBracket);
      if (this.tok() === T.Template && this.lx.tail) this.lx.tok = T.Str;
      m.str = this.moduleName();
      if (isBracketed) this.expect(T.RBracket);
      if (this.eat(T.Assign)) m.a = this.assignment();
      n.list.push(this.done(m));
      if (this.lx.tok !== T.RBrace) this.expect(T.Comma);
    }
    this.binder.close();
    return this.done(n);
  }

  /** What is left of an export in a namespace. The names of the members go in `n.list`, those that are also local variables in `n.list2`. */
  private exportFrom(n: Node, d: Node, body: Node): void {
    if (d.kind === K.Var) {
      eachName(d, name => void n.list.push(name));
      for (const each of d.list) {
        if (each.b !== null && !d.has(F.Declare)) body.list.push(this.made(K.Expr, each, "", this.assignmentOf(each.a!, each.b), null));
      }
      return;
    }
    if (isTypeOnly(d)) return void n.more().targs.push(d);
    body.list.push(d);
    const name = this.made(K.Ident, d, d.kind >= K.TypeAlias ? d.str : d.a!.str, null, null);
    name.pos = d.end;
    n.more().list2.push(name);
    if (d.kind >= K.TypeAlias) d.raw = this.namespace;
    else body.list.push(this.made(K.Expr, d, "", this.assignmentOf(this.dotted(this.namespace + "." + name.str, name), name), null));
  }

  /** From the name on. */
  private namespaceDeclaration(): Node {
    this.enter();
    const n = this.node(K.Namespace);
    this.text.hasWhatIsLowered = true;
    const name = this.nameNode();
    n.str = name.str;
    this.lx.next();
    if (this.tok() !== T.LBrace && this.tok() !== T.Dot) {
      this.semi();
      return this.erased(n);
    }
    const around = this.namespace;
    this.namespace = "%" + n.pos;
    const body = this.node(K.Block);
    const outer = this.binder.enter();
    this.binder.open(true);
    let isStrict = this.in(Ctx.Strict);
    this.within(this.ctx & (Ctx.Strict | Ctx.Ambient), () => {
      if (this.eat(T.Dot)) return this.exportFrom(n, this.namespaceDeclaration(), body);
      this.lx.next();
      if (this.directives(body)) isStrict = true;
      while (!this.eat(T.RBrace)) {
        this.isAtTopOfFunction = true;
        const s = this.statement(true, true);
        const isOfModule = s.kind >= K.Import && s.kind < K.ExportDecl && !isTypeOnly(s);
        if (isOfModule && !this.in(Ctx.Ambient)) this.unexpectedAt(s.pos, "This is only allowed at the top level of a module.");
        if (s.kind === K.ExportDecl) this.exportFrom(n, s.a!, body);
        else body.list.push(s);
      }
    });
    this.binder.closeBody(outer);
    this.binder.leave(outer, false, -1);
    n.a = this.done(this.functionOf(n, isStrict ? F.Method | F.Strict : F.Method, [this.namespace], this.done(body)));
    this.namespace = around;
    const isAlias = (s: Node): boolean => s.kind === K.Var && s.has(F.Optional);
    if (this.in(Ctx.Ambient) || (n.list.length === 0 && body.list.every(s => isTypeOnly(s) || isAlias(s)))) {
      const left = this.erased(n);
      left.str = n.str;
      left.more().targs.push(...n.targs, ...body.list);
      return left;
    }
    this.declare(name, D.Mergeable);
    return this.done(n);
  }
}

export function parseModule(src: string, ts: boolean): Node {
  return parse(new Text(src, Syntax.Module | Syntax.Whole | (ts ? Syntax.TypeScript : 0)));
}

export function parse(text: Text, awaits: boolean = false): Node {
  return new Parser(text).program(awaits ? Ctx.Async : 0);
}

/** What CommonJS puts in a function */
export function parseWrapped(text: Text): Node {
  return new Parser(text).program(Ctx.InFunction);
}

export function parseLiteral(text: Text, data: Node): Node {
  return new Parser(text).literalAt(data.pos);
}

/** The text of a direct `eval`, which may use what the code around the call may use. */
export function parseEval(
  text: Text,
  strict: boolean,
  inFunction: boolean,
  inMethod: boolean,
  inDerivedCtor: boolean,
  inClassInit: boolean,
): Node {
  let ctx = strict ? Ctx.Strict : 0;
  if (inFunction) ctx |= Ctx.NewTarget;
  if (inMethod) ctx |= Ctx.SuperProp;
  if (inDerivedCtor) ctx |= Ctx.SuperCall;
  if (inClassInit) ctx |= Ctx.ClassInit;
  return new Parser(text).program(ctx);
}

export function parseDynamicFunction(text: Text, endOfParameters: i32): Node {
  return new Parser(text).dynamicFunction(endOfParameters);
}

/** For the summaries only, as far as it gets. Whether that is to the end. */
export function skimAll(text: Text, parser: Parser, top: i32): boolean {
  parser.lx.skims = true;
  parser.lx.attempts = 1;
  try {
    parser.program(top);
    return true;
  } catch {
    return false;
  }
}

/** A script that consists of a function with these parameters and the text as its body. */
export function parseBody(text: Text, parameters: string[]): Node {
  const parser = new Parser(text);
  const body = parser.program(Ctx.InFunction | Ctx.NewTarget | Ctx.NoAwait);
  body.kind = K.Block;
  const program = parser.made(K.Program, body, "", null, null);
  program.list.push(parser.made(K.Expr, body, "", parser.functionOf(body, body.flags, parameters, body), null));
  return program;
}

export function fillIn(text: Text, f: Node): void {
  new Parser(text).fillIn(f);
}
