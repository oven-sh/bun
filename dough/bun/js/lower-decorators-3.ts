import { fixedOf, int, u64 } from "dough";
import { NOTHING, bytesOf } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { append, filled } from "../rust/core.ts";
import { IntMap } from "../rust/maps.ts";
import { NO_REF, innerIndex, isSymbolRef } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { isIdentifier } from "./base/text.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { OpCode } from "./ast-op.ts";
import { LocalKind, LocalOrigin, SExpr, SLocal, SReturn } from "./ast-s.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import {
  ClassDecorators,
  DecoratedInitializer,
  FieldNameKind,
  LoweredClass,
  PrivateLoweredInfo,
  accessorStorageName,
  assignTo,
  bumpName3,
  callRt,
  drainCaptureTempDecls,
  initializerGroup,
  insertAfterSuper,
  isConstantKey,
  isConstructor,
  makeStaticBlock,
  newGlobalExpr,
  newSym,
  rewritePrivateAccessesInExpr,
  rewritePrivateAccessesInProperty,
  useRef,
} from "./lower-decorators.ts";
import type { FieldName } from "./lower-decorators.ts";
import { effectStmts, newConstructor } from "./lower-decorators-4.ts";
import { Arg, Class, Decl, Fn, FnBody, Property, PropertyKind } from "./ast-g.ts";
import { ENUM_SET_FUNCTION_NONE, ENUM_SET_PROPERTY_NONE, PropertyFlag } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { EArray, EFunction, EIndex, EObject, EUnary } from "./ast-e.ts";
import { EString } from "./ast-e-2.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { BIdentifier } from "./ast-b.ts";
import { MetadataKind } from "./ast-ts.ts";
import { P } from "./parser-p.ts";
import {
  newExprEArray,
  newExprEFunction,
  newExprEIndex,
  newExprENumber,
  newExprEObject,
  newExprEString,
  newExprEThis,
  newExprEUnary,
  newExprEUndefined,
} from "./parser-p-3.ts";
import { callRuntime } from "./parser-p-10.ts";
import { generateTempVar } from "./parser-p-11.ts";
import { NoOptionalChain } from "./ast-nodes.ts";
import { NO_ARGS, NO_EXPRS, UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS } from "./tables.ts";

const BYTES__INIT = bytesOf("_init");
const BYTES__BASE = bytesOf("_base");
const BYTES__DEC = bytesOf("_dec");
const BYTES__ = bytesOf("_");
const BYTES_WEAKSET = bytesOf("WeakSet");
const BYTES_WEAKMAP = bytesOf("WeakMap");
const BYTES___PRIVATEADD = bytesOf("__privateAdd");
const BYTES__ACC = bytesOf("_acc");
const BYTES___DECORATORS = bytesOf("__decorators");
const BYTES___DECORATORSTART = bytesOf("__decoratorStart");
const BYTES__CLASS = bytesOf("_class");
const BYTES___DECORATORMETADATA = bytesOf("__decoratorMetadata");
const BYTES___DECORATEELEMENT = bytesOf("__decorateElement");
const BYTES___RUNINITIALIZERS = bytesOf("__runInitializers");
const BYTES__COMPUTEDKEY = bytesOf("_computedKey");
const BYTES___PROTO__ = bytesOf("__proto__");
const BYTES___PRIVATEGET = bytesOf("__privateGet");
const BYTES_V = bytesOf("v");
const BYTES___PRIVATESET = bytesOf("__privateSet");

/**
 * Rewrites `class` in place. Members stay where they are written, so
 * fields, static blocks, `this`, `super` and `#private` names keep their
 * native behavior; what the runtime helpers need is added around them.
 * Decorator lists are evaluated in the key of their member and applied by
 * a leading `static {}`. What has to run between two instance fields rides
 * in the initializer of the next one, or the constructor after the last.
 * A `#private` name with a decorated member becomes a WeakMap or WeakSet,
 * which is how the helpers reach it; its methods become function expressions.
 */
export function lowerClassBody(p: P, class_: Class, loc: Loc, nameFromContext: Bytes | null): LoweredClass {
  const p2 = p;
  const tempsBefore = p2.tempRefsToDeclare.length;
  const classDecorators = class_.tsDecorators;
  class_.tsDecorators = NO_EXPRS;
  const hasClassDecorators = classDecorators.length !== 0;
  // `__decorateElement` numbers the initializer lists of accessors and
  // fields in the order it is called: static accessors, instance
  // accessors, static fields, instance fields.
  const nextInitializer: usize[] = filled<usize>(4, 0);
  let hasMemberDecorators: boolean = false;
  const loweredNames = new IntMap<boolean>();
  for (const prop of class_.properties) {
    if (prop.tsDecorators.length === 0) continue;
    hasMemberDecorators = true;
    const key = prop.key;
    if (key !== null) {
      const data = key.data;
      if (data.kind === ExprTag.EPrivateIdentifier) {
        const private_ = data.value;
        loweredNames.set(innerIndex(private_), true);
      }
    }
    const group = initializerGroup(prop);
    if (group !== null) for (let i = group + 1; i < nextInitializer.length; i++) nextInitializer[i]++;
  }
  const hasDecorators = hasClassDecorators || hasMemberDecorators;
  const initRef = hasDecorators ? declaredTemp(p2, BYTES__INIT) : NO_REF;
  let baseRef: SymbolRef | null = null;
  if (hasDecorators) {
    const extends_ = class_.extends_;
    if (extends_ !== null) {
      const base = declaredTemp(p2, BYTES__BASE);
      class_.extends_ = assignTo(p2, base, extends_, extends_.loc);
      baseRef = base;
    }
  }
  const members: Property[] = [];
  const keyEffects: Expr[] = [];
  const instanceEffects: Expr[] = [];
  let firstInstanceHost: [usize, FieldName] | null = null;
  let lastKeyHost: [usize, Expr | null] | null = null;
  let constructor: usize | null = null;
  const storageInits: Expr[] = [];
  const staticBrands: Expr[] = [];
  const instanceBrands: Expr[] = [];
  const decorate: Expr[][] = [[], [], [], []];
  const privateLoweredMap = new IntMap<PrivateLoweredInfo>();
  for (let i = 0; i < class_.properties.length; i++) {
    const slot = class_.properties[i];
    const it = slot;
    const prop = it.copy();
    it.become(Property.initial());
    if (prop.kind === PropertyKind.ClassStaticBlock) {
      members.push(prop);
      continue;
    }
    const key = prop.key!;
    const data = key.data;
    const privateIndex = data.kind === ExprTag.EPrivateIdentifier ? innerIndex(data.value) : null;
    const decorators = prop.tsDecorators;
    prop.tsDecorators = NO_EXPRS;
    // An undecorated `accessor #x` behaves like the field `#x`.
    if (privateIndex !== null && prop.kind === PropertyKind.AutoAccessor && decorators.length === 0) prop.kind = PropertyKind.Normal;
    const isStatic = (prop.flags & (1 << PropertyFlag.IsStatic)) !== 0;
    const isMethod = (prop.flags & (1 << PropertyFlag.IsMethod)) !== 0;
    let kind: u8;
    switch (prop.kind) {
      case PropertyKind.Get:
        kind = 2;
        break;
      case PropertyKind.Set:
        kind = 3;
        break;
      case PropertyKind.AutoAccessor:
        kind = 4;
        break;
      default:
        if (isMethod) {
          kind = 1;
        } else {
          kind = 5;
        }
    }
    const flags = kind + (isStatic ? 8 : 0) + (privateIndex !== null ? 16 : 0);
    const group = (!isStatic ? 1 : 0) + (kind === 5 ? 2 : 0);
    let decRef: SymbolRef | null;
    if (decorators.length !== 0) {
      const dec = declaredTemp(p2, BYTES__DEC);
      const list = newExprEArray(p2, new EArray(decorators, -1, false, false, false, -1), loc);
      keyEffects.push(assignTo(p2, dec, list, loc));
      decRef = dec;
    } else {
      decRef = null;
    }
    // ── `#private` member of a lowered name ──
    if (privateIndex !== null && loweredNames.has(privateIndex)) {
      const privateName = p2.symbols[privateIndex].originalName;
      const nameExpr = newExprEString(p2, EString.init(privateName), loc);
      const existing = privateLoweredMap.get(privateIndex);
      let existing2: PrivateLoweredInfo;
      let storage: SymbolRef;
      if (existing !== null) {
        existing2 = existing.copy();
        storage = existing2.storageRef;
      } else {
        const name = bumpName3(p2, BYTES__, privateName.subarray(1), NOTHING);
        const storage2 = declaredTemp(p2, name);
        const container = newGlobalExpr(p2, isMethod ? BYTES_WEAKSET : BYTES_WEAKMAP, loc);
        storageInits.push(assignTo(p2, storage2, container, loc));
        storage = storage2;
      }
      const info = existing !== null ? existing.copy() : PrivateLoweredInfo.create(storage);
      const storageExpr = useRef(p2, storage, loc);
      if (isMethod) {
        if (existing === null) {
          const this_ = newExprEThis(p2, loc);
          const brand = callRt(p2, loc, BYTES___PRIVATEADD, fixedOf<Expr>([this_, storageExpr]));
          if (isStatic) {
            staticBrands.push(brand);
          } else {
            instanceBrands.push(brand);
          }
        }
        const suffix = kind === 2 ? "_get" : kind === 3 ? "_set" : "_fn";
        const fnName = bumpName3(p2, BYTES__, privateName.subarray(1), bytesOf(suffix));
        const fnRef = declaredTemp(p2, fnName);
        if (kind === 2) info.getterFnRef = fnRef;
        else if (kind === 3) info.setterFnRef = fnRef;
        else info.methodFnRef = fnRef;
        privateLoweredMap.set(privateIndex, info.copy());
        const it3 = prop.value;
        const body = it3 !== null ? it3 : newExprEUndefined(p2, loc);
        if (decRef !== null) {
          const decorated = decorateElement(p2, initRef, flags, nameExpr, decRef, storageExpr, body, loc);
          decorate[group].push(assignTo(p2, fnRef, decorated, loc));
        } else {
          storageInits.push(assignTo(p2, fnRef, body, loc));
        }
        continue;
      }
      let initializerIndex: [SymbolRef, usize] | null = null;
      if (decRef !== null) {
        const extra = kind === 4 ? storageExpr : null;
        let decorated: Expr = decorateElement(p2, initRef, flags, nameExpr, decRef, storageExpr, extra, loc);
        if (kind === 4) {
          const name = bumpName3(p2, BYTES__, privateName.subarray(1), BYTES__ACC);
          const descriptor = declaredTemp(p2, name);
          info.accessorDescRef = descriptor;
          decorated = assignTo(p2, descriptor, decorated, loc);
        }
        decorate[group].push(decorated);
        initializerIndex = [initRef, nextInitializer[group]];
        nextInitializer[group]++;
      }
      privateLoweredMap.set(privateIndex, info.copy());
      const effects = storageInitEffects(p2, storage, prop.initializer, initializerIndex, loc);
      if (isStatic) {
        members.push(makeStaticBlock(p2, effects, loc));
      } else {
        append(instanceEffects, effects);
      }
      continue;
    }
    // ── `accessor x` ──
    if (kind === 4) {
      const storageName = accessorStorageName(p2, prop.key);
      const storage = declaredTemp(p2, storageName);
      const container = newGlobalExpr(p2, BYTES_WEAKMAP, loc);
      storageInits.push(assignTo(p2, storage, container, loc));
      // Hosting key effects makes the getter's key computed; the
      // setter repeats the key as it was.
      let setterFlags: u8 = prop.flags;
      setterFlags |= 1 << PropertyFlag.IsMethod;
      const [nameExpr, keyTemp] = hostKeyEffects(p2, prop, keyEffects, true);
      let getterFlags: u8 = prop.flags;
      getterFlags |= 1 << PropertyFlag.IsMethod;
      const getter = accessorGetter(p2, storage, loc);
      lastKeyHost = [members.length, keyTemp];
      members.push(new Property(null, PropertyKind.Get, getterFlags, null, NO_EXPRS, prop.key, getter, { kind: MetadataKind.MNone }));
      // `__decorateElement` defines a decorated accessor itself: the
      // getter only holds the key.
      if (decRef === null) {
        const setter = accessorSetter(p2, storage, loc);
        members.push(new Property(null, PropertyKind.Set, setterFlags, null, NO_EXPRS, nameExpr, setter, { kind: MetadataKind.MNone }));
      }
      let initializerIndex: [SymbolRef, usize] | null = null;
      if (decRef !== null) {
        const this_ = newExprEThis(p2, loc);
        const storageExpr = useRef(p2, storage, loc);
        decorate[group].push(decorateElement(p2, initRef, flags, nameExpr, decRef, this_, storageExpr, loc));
        initializerIndex = [initRef, nextInitializer[group]];
        nextInitializer[group]++;
      }
      const effects = storageInitEffects(p2, storage, prop.initializer, initializerIndex, loc);
      if (isStatic) {
        members.push(makeStaticBlock(p2, effects, loc));
      } else {
        append(instanceEffects, effects);
      }
      continue;
    }
    // ── Members that stay as written ──
    let fieldName: FieldName = { kind: FieldNameKind.Unknown };
    let nameExpr: Expr = key;
    if (isConstructor(prop)) {
      constructor = members.length;
    } else if (privateIndex !== null) {
      const name = p2.symbols[privateIndex].originalName;
      fieldName = { kind: FieldNameKind.Key, value: newExprEString(p2, EString.init(name), loc) };
    } else {
      // Only a field that may carry effects has to name its function itself.
      let it3: Expr | null;
      const namesFunction =
        !isMethod &&
        !isStatic &&
        (instanceEffects.length !== 0 || firstInstanceHost === null) &&
        (it3 = prop.initializer) !== null &&
        it3.isAnonymousNamed();
      let keyTemp: Expr | null;
      const [lhs, lhs2] = hostKeyEffects(p2, prop, keyEffects, decRef !== null || namesFunction);
      nameExpr = lhs;
      keyTemp = lhs2;
      lastKeyHost = [members.length, keyTemp];
      if (isConstantKey(nameExpr)) {
        fieldName = { kind: FieldNameKind.Key, value: nameExpr };
      } else if (namesFunction) {
        fieldName = { kind: FieldNameKind.Computed, value: nameExpr };
      }
    }
    let extraInitializer: Expr | null = null;
    if (decRef !== null) {
      const this_ = newExprEThis(p2, loc);
      decorate[group].push(decorateElement(p2, initRef, flags, nameExpr, decRef, this_, null, loc));
      if (!isMethod) {
        const decoratedInitializer2 = decoratedInitializer(p2, initRef, nextInitializer[group], prop.initializer, loc);
        const { value, extra } = decoratedInitializer2;
        nextInitializer[group]++;
        prop.initializer = value;
        extraInitializer = extra;
      }
    }
    if (!isMethod && !isStatic) {
      if (instanceEffects.length !== 0) {
        instanceEffects.push(hostedInitializer(p2, prop.initializer, fieldName, loc));
        prop.initializer = Expr.joinAllWithComma(instanceEffects);
        instanceEffects.length = 0;
      }
      if (firstInstanceHost === null) firstInstanceHost = [members.length, fieldName];
    }
    members.push(prop);
    if (extraInitializer !== null) {
      const extra = extraInitializer;
      if (isStatic) {
        members.push(makeStaticBlock(p2, [extra], loc));
      } else {
        instanceEffects.push(extra);
      }
    }
  }
  // ── Decorator lists written after the last key that can hold them ──
  const leading: Expr[] = [];
  if (keyEffects.length !== 0) {
    if (lastKeyHost !== null) {
      const [host, keyTemp] = lastKeyHost;
      appendKeyEffects(p2, members[host], keyEffects, keyTemp);
    } else {
      // No member has a key: `static [(lists, "__decorators")]() {}`,
      // deleted before anything can see it.
      const key = newExprEString(p2, EString.fromStatic(BYTES___DECORATORS), loc);
      keyEffects.push(key);
      let flags: u8 = 1 << PropertyFlag.IsMethod;
      flags |= 1 << PropertyFlag.IsStatic;
      flags |= 1 << PropertyFlag.IsComputed;
      members.push(
        new Property(
          null,
          PropertyKind.Normal,
          flags,
          null,
          NO_EXPRS,
          Expr.joinAllWithComma(keyEffects),
          newExprEFunction(p2, new EFunction(Fn.initial()), loc),
          { kind: MetadataKind.MNone },
        ),
      );
      const this_ = newExprEThis(p2, loc);
      const member = newExprEIndex(p2, new EIndex(key, this_, NoOptionalChain.None, false), loc);
      leading.push(
        newExprEUnary(p2, new EUnary(OpCode.UnDelete, member, UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS), loc),
      );
    }
  }
  // ── The leading static block ──
  append(leading, storageInits);
  append(leading, staticBrands);
  let classDecoratorsResult: ClassDecorators | null = null;
  if (hasDecorators) {
    const base = baseRef !== null ? useRef(p2, baseRef, loc) : newExprEUndefined(p2, loc);
    const start = callRt(p2, loc, BYTES___DECORATORSTART, fixedOf<Expr>([base]));
    leading.push(assignTo(p2, initRef, start, loc));
    const hasStaticMethodDecorators = decorate[0].length !== 0;
    for (const group of decorate) append(leading, group);
    if (hasClassDecorators) {
      const dec = declaredTemp(p2, BYTES__DEC);
      const list = newExprEArray(p2, new EArray(classDecorators, -1, false, false, false, -1), loc);
      const evaluate = assignTo(p2, dec, list, loc);
      const name2 = class_.className;
      const name = name2 !== null ? p2.symbols[innerIndex(name2.ref)].originalName : nameFromContext !== null ? nameFromContext : NOTHING;
      // A named class has the binding its body reads (`visit_class`).
      const decoratedRef = isSymbolRef(class_.innerClassRef)
        ? class_.innerClassRef
        : declaredTemp(p2, isIdentifier(name) ? bumpName3(p2, BYTES__, name, NOTHING) : BYTES__CLASS);
      const this_ = newExprEThis(p2, loc);
      const name3 = newExprEString(p2, EString.init(name), loc);
      const decorated = decorateElement(p2, initRef, 0, name3, dec, this_, null, loc);
      leading.push(assignTo(p2, decoratedRef, decorated, loc));
      const decorated2 = useRef(p2, decoratedRef, loc);
      classDecoratorsResult = new ClassDecorators(evaluate, decoratedRef, runInitializers(p2, initRef, 1, decorated2, loc));
    } else {
      const args: Expr[] = [useRef(p2, initRef, loc), newExprEThis(p2, loc)];
      leading.push(callRt(p2, loc, BYTES___DECORATORMETADATA, fixedOf(args)));
    }
    if (hasStaticMethodDecorators) {
      const this_ = newExprEThis(p2, loc);
      leading.push(runInitializers(p2, initRef, 3, this_, loc));
    }
  }
  // ── What runs before the first instance field ──
  const instancePrologue = instanceBrands;
  if (decorate[1].length !== 0) {
    const this_ = newExprEThis(p2, loc);
    instancePrologue.push(runInitializers(p2, initRef, 5, this_, loc));
  }
  const constructorEffects: Expr[] = [];
  if (firstInstanceHost !== null) {
    const [host, fieldName] = firstInstanceHost;
    if (instancePrologue.length !== 0) {
      const host2 = members[host];
      instancePrologue.push(hostedInitializer(p2, host2.initializer, fieldName, loc));
      host2.initializer = Expr.joinAllWithComma(instancePrologue);
    }
  } else {
    append(constructorEffects, instancePrologue);
  }
  append(constructorEffects, instanceEffects);
  let leading2: Property | null = leading.length !== 0 ? makeStaticBlock(p2, leading, loc) : null;
  if (privateLoweredMap.size !== 0) {
    for (let i = 0; i < members.length; i++) {
      const member = members[i];
      rewritePrivateAccessesInProperty(p2, member, privateLoweredMap);
    }
    if (leading2 !== null) {
      const member: Property = leading2;
      rewritePrivateAccessesInProperty(p2, member, privateLoweredMap);
    }
    for (let i = 0; i < constructorEffects.length; i++) {
      constructorEffects[i] = rewritePrivateAccessesInExpr(p2, constructorEffects[i], privateLoweredMap);
    }
  }
  let newConstructor2: Property | null = null;
  if (constructorEffects.length !== 0) {
    if (constructor !== null) {
      const constructor2: usize = constructor;
      const stmts = effectStmts(p2, constructorEffects, loc);
      insertAfterSuper(members[constructor2], stmts);
    } else {
      newConstructor2 = newConstructor(p2, class_.extends_ !== null, constructorEffects, loc);
    }
  }
  const properties: Property[] = [];
  if (newConstructor2 !== null) properties.push(newConstructor2);
  if (leading2 !== null) properties.push(leading2);
  for (const x of members) properties.push(x);
  class_.properties = fixedOf(properties);
  class_.hasDecorators = false;
  class_.shouldLowerStandardDecorators = false;
  let innerBinding: Stmt | null;
  found: {
    if (isSymbolRef(class_.innerClassRef)) {
      const binding = new Binding(loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(class_.innerClassRef) });
      innerBinding = new Stmt(loc, {
        kind: StmtTag.SLocal,
        value: new SLocal(LocalKind.KLet, fixedOf([new Decl(binding, null)]), false, LocalOrigin.Normal),
      });
      break found;
    }
    innerBinding = null;
  }
  return new LoweredClass(drainCaptureTempDecls(p2, tempsBefore, loc), innerBinding, classDecoratorsResult);
}

/** A temporary the `var` next to the class declares. */
export function declaredTemp(p: P, name: Bytes): SymbolRef {
  const ref = generateTempVar(p, name);
  p.tempRefsToDeclare.push(ref);
  return ref;
}

/** `__decorateElement(_init, flags, name, _dec, target[, extra])` */
function decorateElement(
  p: P,
  initRef: SymbolRef,
  flags: number,
  name: Expr,
  dec: SymbolRef,
  target: Expr,
  extra: Expr | null,
  loc: Loc,
): Expr {
  const args: Expr[] = [];
  args.push(useRef(p, initRef, loc));
  args.push(newExprENumber(p, flags, loc));
  args.push(name);
  args.push(useRef(p, dec, loc));
  args.push(target);
  if (extra !== null) args.push(extra);
  return callRuntime(p, loc, BYTES___DECORATEELEMENT, fixedOf(args));
}

/** `__runInitializers(_init, flags, target)` */
function runInitializers(p: P, initRef: SymbolRef, flags: number, target: Expr, loc: Loc): Expr {
  const args: Expr[] = [useRef(p, initRef, loc), newExprENumber(p, flags, loc), target];
  return callRt(p, loc, BYTES___RUNINITIALIZERS, fixedOf(args));
}

/**
 * Moves `effects` into the key of `prop` so they run where the member is
 * defined. Returns the key as `__decorateElement` names it; `reuse_key`
 * keeps a computed key in a temporary for that, which is also returned.
 */
function hostKeyEffects(p: P, prop: Property, effects: Expr[], reuseKey: boolean): [Expr, Expr | null] {
  const key = prop.key!;
  const isConstant = (prop.flags & (1 << PropertyFlag.IsComputed)) === 0 || isConstantKey(key);
  if (!isConstant && reuseKey) {
    const keyRef = declaredTemp(p, BYTES__COMPUTEDKEY);
    effects.push(assignTo(p, keyRef, key, key.loc));
    prop.key = Expr.joinAllWithComma(effects);
    effects.length = 0;
    const keyTemp = useRef(p, keyRef, key.loc);
    return [keyTemp, keyTemp];
  }
  if (effects.length !== 0) {
    effects.push(keyAsValue(p, prop, key));
    prop.key = Expr.joinAllWithComma(effects);
    prop.flags |= 1 << PropertyFlag.IsComputed;
    effects.length = 0;
  }
  return [key, null];
}

/**
 * The key of `prop` as the expression a computed key needs. The visit pass
 * keys the field of a TypeScript parameter property by an identifier.
 */
function keyAsValue(p: P, prop: Property, key: Expr): Expr {
  if ((prop.flags & (1 << PropertyFlag.IsComputed)) === 0) {
    const data = key.data;
    if (data.kind === ExprTag.EIdentifier) {
      const id = data.value;
      const name = p.symbols[innerIndex(id)].originalName;
      return newExprEString(p, EString.init(name), key.loc);
    }
  }
  return key;
}

/**
 * Runs `effects` right after the key of `prop` is evaluated. `key_temp`
 * is the temporary `host_key_effects` left the key in.
 */
function appendKeyEffects(p: P, prop: Property, effects: Expr[], keyTemp: Expr | null): void {
  const key = prop.key!;
  const parts: Expr[] = [];
  if (keyTemp !== null) {
    parts.push(key);
    append(parts, effects);
    parts.push(keyTemp);
  } else if ((prop.flags & (1 << PropertyFlag.IsComputed)) === 0 || isConstantKey(key)) {
    append(parts, effects);
    parts.push(keyAsValue(p, prop, key));
  } else {
    const data = key.data;
    if (data.kind === ExprTag.EBinary && data.value.op === OpCode.BinComma && isConstantKey(data.value.right)) {
      const comma = data.value;
      parts.push(comma.left);
      append(parts, effects);
      parts.push(comma.right);
    } else {
      const keyRef = declaredTemp(p, BYTES__COMPUTEDKEY);
      parts.push(assignTo(p, keyRef, key, key.loc));
      append(parts, effects);
      parts.push(useRef(p, keyRef, key.loc));
    }
  }
  prop.key = Expr.joinAllWithComma(parts);
  prop.flags |= 1 << PropertyFlag.IsComputed;
}

/**
 * The initializer of a field that is about to go behind a comma. There an
 * anonymous function or class is not named by the field any more.
 */
function hostedInitializer(p: P, initializer: Expr | null, fieldName: FieldName, loc: Loc): Expr {
  if (initializer === null) return newExprEUndefined(p, loc);
  if (!initializer.isAnonymousNamed()) return initializer;
  if (fieldName.kind === FieldNameKind.Unknown) return initializer;
  const key = fieldName.value;
  let flags: u8 = ENUM_SET_PROPERTY_NONE;
  let holds2 = fieldName.kind === FieldNameKind.Computed;
  if (!holds2) {
    let holds = false;
    const data = key.data;
    if (data.kind === ExprTag.EString && data.value.eqlComptime(BYTES___PROTO__)) holds = true;
    holds2 = holds;
  }
  if (holds2) flags |= 1 << PropertyFlag.IsComputed;
  let properties: Property[] = [];
  properties.push(new Property(null, PropertyKind.Normal, flags, null, NO_EXPRS, key, initializer, { kind: MetadataKind.MNone }));
  const object = newExprEObject(p, new EObject(fixedOf(properties), -1, true, false, false, -1), initializer.loc);
  return newExprEIndex(p, new EIndex(key, object, NoOptionalChain.None, false), initializer.loc);
}

/**
 * `__runInitializers(_init, n, this, initializer)` for the value of a
 * decorated field or accessor, and the call that runs the extra
 * initializers once it is defined.
 */
function decoratedInitializer(p: P, initRef: SymbolRef, index: usize, initializer: Expr | null, loc: Loc): DecoratedInitializer {
  const args: Expr[] = [];
  args.push(useRef(p, initRef, loc));
  args.push(newExprENumber(p, (4 + 2 * index) * 2, loc));
  args.push(newExprEThis(p, loc));
  if (initializer !== null) args.push(initializer);
  const value = callRuntime(p, loc, BYTES___RUNINITIALIZERS, fixedOf(args));
  const this_ = newExprEThis(p, loc);
  const extra = runInitializers(p, initRef, int(u64((5 + 2 * index) * 2) | u64(1)), this_, loc);
  return new DecoratedInitializer(value, extra);
}

/**
 * `__privateAdd(this, storage, initializer)`. `decorated` is the
 * `_init` temporary and the index of the member's initializer list.
 */
function storageInitEffects(p: P, storage: SymbolRef, initializer: Expr | null, decorated: [SymbolRef, usize] | null, loc: Loc): Expr[] {
  const effects: Expr[] = [];
  let it: [Expr, Expr | null];
  if (decorated !== null) {
    const [initRef, index] = decorated;
    const decorated2 = decoratedInitializer(p, initRef, index, initializer, loc);
    it = [decorated2.value, decorated2.extra];
  } else {
    it = [initializer !== null ? initializer : newExprEUndefined(p, loc), null];
  }
  const [value, extra] = it;
  const this_ = newExprEThis(p, loc);
  const storage2 = useRef(p, storage, loc);
  effects.push(callRt(p, loc, BYTES___PRIVATEADD, fixedOf<Expr>([this_, storage2, value])));
  if (extra !== null) effects.push(extra);
  return effects;
}

/** `function() { return __privateGet(this, storage) }` */
function accessorGetter(p: P, storage: SymbolRef, loc: Loc): Expr {
  const this_ = newExprEThis(p, loc);
  const storage2 = useRef(p, storage, loc);
  const get = callRt(p, loc, BYTES___PRIVATEGET, fixedOf<Expr>([this_, storage2]));
  const body = fixedOf<Stmt>([new Stmt(loc, { kind: StmtTag.SReturn, value: new SReturn(get) })]);
  const func = new Fn(null, -1, NO_ARGS, new FnBody(loc, body), NO_REF, ENUM_SET_FUNCTION_NONE, { kind: MetadataKind.MNone });
  return newExprEFunction(p, new EFunction(func), loc);
}

/** `function(v) { __privateSet(this, storage, v) }` */
function accessorSetter(p: P, storage: SymbolRef, loc: Loc): Expr {
  const param = newSym(p, SymbolKind.Other, BYTES_V);
  const this_ = newExprEThis(p, loc);
  const storage2 = useRef(p, storage, loc);
  const value = useRef(p, param, loc);
  const set = callRt(p, loc, BYTES___PRIVATESET, fixedOf<Expr>([this_, storage2, value]));
  const body = effectStmts(p, [set], loc);
  const arg = new Arg(NO_EXPRS, new Binding(loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(param) }), null, false, {
    kind: MetadataKind.MNone,
  });
  const func = new Fn(null, -1, fixedOf<Arg>([arg]), new FnBody(loc, fixedOf(body)), NO_REF, ENUM_SET_FUNCTION_NONE, {
    kind: MetadataKind.MNone,
  });
  return newExprEFunction(p, new EFunction(func), loc);
}

export function exprStmt(p: P, value: Expr, loc: Loc): Stmt {
  return new Stmt(loc, { kind: StmtTag.SExpr, value: new SExpr(value, false) });
}
