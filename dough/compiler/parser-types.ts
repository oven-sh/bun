"use dough";
import { F, K, Node, T } from "./ast.ts";
import { D } from "./binder.ts";
import { Ctx, ParserBase } from "./parser-base.ts";
import { W } from "./text.ts";

export abstract class TypeParser extends ParserBase {
  /** What old decorators use of the scope around their class, though it is written where that does not show. */
  readonly usedOutside: u32[] = [];
  notesTypeNames = false;

  /** What is named in a type is not used. */
  private inType(parse: () => Node): Node {
    const used = this.binder.used.length;
    const uses = this.binder.uses;
    const t = this.within(this.ctx & Ctx.NoCondType, parse);
    this.binder.used.length = used;
    this.binder.uses = uses;
    return t;
  }

  private isCloseAngle(): boolean {
    const t = this.lx.tok;
    return t === T.Gt || t === T.Shr || t === T.UShr || t === T.Ge || t === T.ShrEq || t === T.UShrEq;
  }

  /** Leaves `>` as the current token. */
  reachCloseAngle(): void {
    if (!this.isCloseAngle()) this.unexpected();
    this.lx.split(T.Gt);
  }

  closeAngle(): void {
    this.reachCloseAngle();
    this.lx.next();
  }

  typeParameters(into: Node): void {
    this.expect(T.Lt);
    this.text.isDoubtful ||= this.isCloseAngle();
    while (!this.isCloseAngle()) {
      const p = this.node(K.TParam);
      while (
        this.eat(T.Const) ||
        this.eat(T.In) ||
        (this.isWord(W.Out) && this.isModifier(false) && this.peek() !== T.Extends && this.eatWord(W.Out))
      );
      if (this.tok() !== T.Name) this.unexpected();
      p.str = this.anyName();
      if (this.eat(T.Extends)) p.a = this.nestedType();
      if (this.eat(T.Assign)) p.b = this.nestedType();
      into.more().targs.push(this.done(p));
      if (!this.eat(T.Comma)) break;
    }
    this.closeAngle();
  }

  isOpenAngle(): boolean {
    return this.lx.tok === T.Lt || this.lx.tok === T.Shl;
  }

  /** Up to the `>`. */
  typeArgumentList(into: Node): void {
    this.lx.split(T.Lt);
    this.lx.next();
    do into.more().targs.push(this.nestedType());
    while (this.eat(T.Comma) && !this.isCloseAngle());
    this.reachCloseAngle();
  }

  typeArguments(into: Node): void {
    this.typeArgumentList(into);
    this.lx.next();
  }

  private startsExpression(): boolean {
    const t = this.tok();
    if (t >= T.Break) return t !== T.In && t !== T.Instanceof;
    if (t === T.Name) return this.lx.id !== W.As && this.lx.id !== W.Satisfies;
    return (t > T.Name && t <= T.LBrace) || t === T.LBracket || (t >= T.Bang && t <= T.Dec) || t === T.At;
  }

  /** After an expression, where `<` may be an operator as well. */
  tryTypeArguments(into: Node): boolean {
    const found = this.attempt(() => {
      this.typeArgumentList(into);
      if (this.lx.byte(this.lx.pos) === 61 || this.lx.byte(this.lx.pos) === 62) return null;
      this.lx.next();
      const t = this.tok();
      if (t === T.LParen || t === T.Template) return into;
      if (t === T.Plus || t === T.Minus || t === T.Lt || t === T.Gt) return null;
      return this.lx.nl || !this.startsExpression() ? into : null;
    });
    if (found === null && into.targs.length > 0) into.more().targs.length = 0;
    return found !== null;
  }

  returnType(): Node {
    const lx = this.lx;
    if (lx.tok !== T.Name && lx.tok !== T.This) return this.type();
    const s = lx.save();
    const n = this.node(K.TPred);
    if (this.isWord(W.Asserts)) {
      const t = this.peekSameLine();
      if (t === T.Name || t === T.This) {
        lx.next();
        n.flags |= F.Asserts;
      }
    }
    n.str = this.anyName();
    if (!lx.nl && this.eatWord(W.Is)) n.a = this.type();
    if (n.a !== null || n.has(F.Asserts)) return this.done(n);
    lx.restore(s);
    return this.type();
  }

  private signature(n: Node, separator: T): Node {
    if (this.lx.tok === T.Lt) this.typeParameters(n);
    this.within(0, () => this.parameters(n, D.Nothing));
    if (separator === T.Arrow && this.tok() !== T.Arrow) this.unexpected();
    if (this.eat(separator)) n.a = (this.in(Ctx.NoCondType) ? this.attempt(() => this.resultBeforeQuestion()) : null) ?? this.returnType();
    return this.done(n);
  }

  /** `A extends () => B extends C ? D : E ? F : G` */
  private resultBeforeQuestion(): Node | null {
    const t = this.within(0, () => this.returnType());
    return this.tok() === T.Question ? t : null;
  }

  private skipBalanced(): void {
    let depth = 0;
    do {
      const t = this.tok();
      if (t === T.LBrace || t === T.LBracket || t === T.LParen) depth++;
      else if (t === T.RBrace || t === T.RBracket || t === T.RParen) depth--;
      else if (t === T.EOF) this.unexpected();
      this.lx.next();
    } while (depth > 0);
  }

  /** The current token is `(`. */
  private isFunctionType(): boolean {
    return this.looksAhead(() => {
      if (this.tok() === T.RParen || this.tok() === T.Ellipsis) return true;
      if (this.tok() === T.LBrace || this.tok() === T.LBracket) this.skipBalanced();
      else if (this.tok() === T.Name || this.tok() === T.This) this.lx.next();
      else return false;
      const t = this.tok();
      return t === T.Colon || t === T.Comma || t === T.Question || t === T.Assign || (t === T.RParen && this.peek() === T.Arrow);
    });
  }

  type(): Node {
    return this.inType(() => this.anyType());
  }

  /** Between brackets of some kind. */
  private nestedType(): Node {
    return this.within(0, () => this.type());
  }

  private functionType(): Node | null {
    const lx = this.lx;
    if (lx.tok === T.Lt || (lx.tok === T.LParen && this.isFunctionType())) return this.signature(this.node(K.TFunc), T.Arrow);
    if (this.isWord(W.Abstract) && this.peek() === T.New) lx.next();
    if (this.tok() !== T.New) return null;
    const n = this.node(K.TFunc);
    n.flags |= F.Ctor;
    lx.next();
    return this.signature(n, T.Arrow);
  }

  private anyType(): Node {
    this.enter();
    const t = this.typeList(T.Bar);
    if (this.tok() !== T.Extends || this.lx.nl || this.in(Ctx.NoCondType)) return t;
    const n = this.nodeAt(K.TCond, t.pos);
    this.lx.next();
    n.a = t;
    n.b = this.within(Ctx.NoCondType, () => this.anyType());
    this.expect(T.Question);
    n.c = this.anyType();
    this.expect(T.Colon);
    n.d = this.anyType();
    return this.done(n);
  }

  private typeList(op: T): Node {
    const n = this.node(op === T.Bar ? K.TUnion : K.TInter);
    this.eat(op);
    do n.list.push(op === T.Bar ? this.typeList(T.Amp) : (this.functionType() ?? this.typeOperator()));
    while (this.eat(op));
    return n.list.length === 1 ? n.list[0] : this.done(n);
  }

  /** `extends` after `infer T` may begin a conditional type instead. */
  private constraint(): Node | null {
    const isCertain = this.in(Ctx.NoCondType);
    this.lx.next();
    const t = this.within(Ctx.NoCondType, () => this.anyType());
    return isCertain || this.tok() !== T.Question ? t : null;
  }

  private typeOperator(): Node {
    const lx = this.lx;
    if (lx.tok === T.Name && ((lx.id >= W.Keyof && lx.id <= W.Infer) || lx.id === W.Readonly)) {
      const t = this.peek();
      if ((t >= T.Name && t <= T.LBrace) || t === T.LParen || t === T.LBracket || (t >= T.Break && t !== T.Extends && t !== T.In)) {
        const n = this.node(lx.id === W.Keyof ? K.TKeyof : lx.id === W.Infer ? K.TInfer : K.TReadonly);
        lx.next();
        this.enter();
        if (n.kind !== K.TInfer) n.a = this.typeOperator();
        else n.str = this.anyName();
        if (n.kind === K.TInfer && this.tok() === T.Extends) this.attempt(() => this.constraint());
        return this.done(n);
      }
    }
    let t = this.primaryType();
    while (!lx.nl && (this.tok() === T.LBracket || this.tok() === T.Bang)) {
      if (this.eat(T.Bang)) continue;
      lx.next();
      const n = this.nodeAt(K.TArray, t.pos);
      n.a = t;
      if (this.tok() !== T.RBracket) {
        n.kind = K.TIndexed;
        n.b = this.nestedType();
      }
      this.expect(T.RBracket);
      t = this.done(n);
    }
    return t;
  }

  dottedName(): string {
    let s = this.anyName();
    while (this.eat(T.Dot)) {
      if (this.tok() === T.Private) this.lx.tok = T.Name;
      s += "." + this.anyName();
    }
    return s;
  }

  private tupleType(): Node {
    const n = this.node(K.TTuple);
    this.lx.next();
    while (!this.eat(T.RBracket)) {
      const rest = this.eat(T.Ellipsis);
      let optional = false;
      if (this.isNameOrKeyword() && this.looksAhead(() => this.tok() === T.Colon || (this.eat(T.Question) && this.tok() === T.Colon))) {
        this.lx.next();
        optional = this.eat(T.Question);
        this.lx.next();
      }
      let t = this.nestedType();
      if (rest || optional || this.eat(T.Question)) t = this.made(rest ? K.TRest : K.TOptional, t, "", t, null);
      n.list.push(t);
      if (this.tok() !== T.RBracket) this.expect(T.Comma);
    }
    return this.done(n);
  }

  private importType(): Node {
    const n = this.simple(K.TOpaque);
    this.skipBalanced();
    while (this.eat(T.Dot)) this.anyName();
    if (this.isOpenAngle() && !this.lx.nl) this.typeArguments(n);
    return this.done(n);
  }

  private primaryType(): Node {
    const lx = this.lx;
    switch (lx.tok) {
      case T.LParen: {
        lx.next();
        const t = this.nestedType();
        this.expect(T.RParen);
        return t;
      }
      case T.LBracket:
        return this.tupleType();
      case T.LBrace: {
        if (this.isMappedType()) return this.mappedType();
        const n = this.node(K.TObject);
        this.typeMembers(n);
        return this.done(n);
      }
      case T.Str:
      case T.Num:
      case T.BigInt:
      case T.True:
      case T.False:
      case T.Minus: {
        const n = this.node(K.TLit);
        if (lx.tok === T.Minus) {
          n.a = this.simple(K.Unary);
          n.a.op = T.Minus;
          n.a.a = this.primary();
        } else {
          n.a = this.primary();
        }
        return this.done(n);
      }
      case T.Template: {
        const n = this.node(K.TRef);
        n.str = "string";
        while (!lx.tail) {
          n.flags |= F.Computed;
          lx.next();
          this.nestedType();
          if (this.tok() !== T.RBrace) this.unexpected();
          lx.continueTemplate();
        }
        lx.next();
        return this.done(n);
      }
      case T.Typeof: {
        const n = this.simple(K.TTypeof);
        if (this.tok() === T.Import) return this.importType();
        n.str = this.dottedName();
        if (this.isOpenAngle() && !lx.nl) this.typeArguments(n);
        return this.done(n);
      }
      case T.This:
        return this.simple(K.TThis);
      case T.Import:
        return this.importType();
      default: {
        if (lx.tok >= T.Break && lx.tok !== T.Void && lx.tok !== T.Null && lx.tok !== T.Const) this.unexpected();
        const n = this.node(K.TRef);
        if (this.notesTypeNames && lx.tok === T.Name) this.usedOutside.push(lx.id);
        n.str = this.dottedName();
        if (this.isOpenAngle() && !lx.nl) this.typeArguments(n);
        return this.done(n);
      }
    }
  }

  private isMappedType(): boolean {
    return this.looksAhead(() => {
      if (!this.eat(T.Plus)) this.eat(T.Minus);
      this.eatWord(W.Readonly);
      return this.eat(T.LBracket) && this.isNameOrKeyword() && this.peek() === T.In;
    });
  }

  /** `+` or `-` or nothing. True for `-`. */
  private removes(): boolean {
    return !this.eat(T.Plus) && this.eat(T.Minus);
  }

  private mappedType(): Node {
    const n = this.simple(K.TMapped);
    const removesReadonly = this.removes();
    if (this.eatWord(W.Readonly) && !removesReadonly) n.flags |= F.Readonly;
    this.lx.next();
    n.str = this.anyName();
    this.lx.next();
    n.a = this.nestedType();
    if (this.eatWord(W.As)) this.nestedType(), (n.flags |= F.Computed);
    this.expect(T.RBracket);
    const removesOptional = this.removes();
    if (this.eat(T.Question) && !removesOptional) n.flags |= F.Optional;
    if (this.eat(T.Colon)) n.b = this.nestedType();
    if (!this.eat(T.Semi)) this.eat(T.Comma);
    while (!this.eat(T.RBrace)) this.typeMember();
    return this.done(n);
  }

  isIndexSignature(): boolean {
    return this.looksAhead(() => this.isNameOrKeyword() && this.peek() === T.Colon);
  }

  typeMembers(into: Node): void {
    this.expect(T.LBrace);
    while (!this.eat(T.RBrace)) into.list.push(this.typeMember());
  }

  typeMember(): Node {
    return this.within(0, () => this.inType(() => this.memberOfType()));
  }

  private memberOfType(): Node {
    const lx = this.lx;
    const m = this.node(K.TMember);
    if (this.isWord(W.Readonly) && this.isModifier(true)) {
      m.flags |= F.Readonly;
      lx.next();
    }
    if (lx.tok === T.New && (this.peek() === T.LParen || this.peek() === T.Lt)) {
      lx.next();
      m.flags |= F.Ctor;
    }
    if (this.tok() === T.LParen || this.tok() === T.Lt) {
      m.flags |= F.CallSig;
      m.c = this.signature(this.node(K.TFunc), T.Colon);
    } else if (this.tok() === T.LBracket && this.isIndexSignature()) {
      m.flags |= F.IndexSig;
      lx.next();
      lx.next();
      lx.next();
      m.a = this.anyType();
      this.expect(T.RBracket);
      this.eat(T.Question);
      if (this.eat(T.Colon)) m.c = this.anyType();
    } else {
      this.methodPrefix(m);
      this.propertyKey(m, false);
      if (this.eat(T.Question)) m.flags |= F.Optional;
      if (this.tok() === T.LParen || this.tok() === T.Lt) {
        if ((m.flags & (F.Getter | F.Setter)) === 0) m.flags |= F.Method;
        m.c = this.signature(this.node(K.TFunc), T.Colon);
      } else if (this.eat(T.Colon)) {
        m.c = this.anyType();
      }
    }
    if (!this.eat(T.Comma)) this.semi();
    return this.done(m);
  }
}
