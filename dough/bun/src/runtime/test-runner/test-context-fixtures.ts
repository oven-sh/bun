"use on demand";
import { type Bytes, isSame, isText, kept } from "../../../rust/bytes.ts";
import { Ref, failureOf, orderOf, unreachable } from "../../../rust/core.ts";
import { displayed } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { type Aim, aim, oneOf } from "../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { int, letters } from "dough";
import { JestFileGeneration } from "../../ahead.ts";
import { quote } from "../../bun-core/fmt.ts";
import { ThrownJsError } from "../../bun-core/global.ts";
import { CoreString, utf8BytesSlice } from "../../bun-core/string/index.ts";
import {
  cleanupGetCached,
  cleanupSetCached,
  jsActiveFixtureContextGetCached,
  jsActiveFixtureContextSetCached,
  jsActiveFixtureFixturesGetCached,
  jsActiveFixtureFixturesSetCached,
  jsActiveFixtureFromJs,
  jsActiveFixtureReadyGetCached,
  jsActiveFixtureReadySetCached,
  jsActiveFixtureReleaseGetCached,
  jsActiveFixtureReleaseSetCached,
  jsTestFixturesFromJs,
  returnedGetCached,
  returnedSetCached,
  scopedGetCached,
  scopedSetCached,
  valueGetCached,
  valueSetCached,
  valuesGetCached,
  valuesSetCached,
} from "../../codegen/generated-bindgen-bun-runtime.ts";
import { intoJsWrapper, jsLocalAsClassRef, jsWrapperToJs } from "../../jsc/bindgen.ts";
import type { WrapperGuard } from "../../jsc/index.ts";
import { CreateJSFunctionOptions, jsFunctionCreate } from "../../jsc/jsfunction.ts";
import {
  jsGlobalObjectCreateAggregateErrorWithArray,
  jsGlobalObjectCreateErrorInstance,
  jsGlobalObjectTakeException,
  jsGlobalObjectThrow,
  jsGlobalObjectThrowInvalidArgumentTypeValue,
  jsGlobalObjectThrowInvalidArgumentTypeValueOneOf,
  jsGlobalObjectThrowTypeError,
  jsGlobalObjectThrowValue,
} from "../../jsc/jsglobal-object.ts";
import { jsPromiseCreate, jsPromiseReject, jsPromiseResolve, jsPromiseToJs } from "../../jsc/jspromise.ts";
import { JSPropertyIteratorOptions } from "../../jsc/jsproperty-iterator.ts";
import {
  jsValueCreateEmptyArray,
  jsValueCreateEmptyObject,
  jsValueGet2,
  jsValueGetIndex,
  jsValueGetLength,
  jsValueIsArray,
  jsValueIsCallable,
  jsValueIsObject,
  jsValueIsString,
  jsValuePush,
  jsValuePut,
  jsValuePutIndex,
  jsValuePutMayBeIndex,
  jsValueToBoolean,
  jsValueToObject,
  jsValueToUtf8,
} from "../../jsc/jsvalue.ts";
import type { Rc } from "../../model/alloc/rcs/rc.ts";
import { cloneUtf8 } from "../../model/core/string.ts";
import {
  Bun__ActiveFixture__onCleanup,
  Bun__ActiveFixture__onFulfilled,
  Bun__ActiveFixture__onRejected,
  Bun__ActiveFixture__setUp,
  Bun__ActiveFixture__tearDown,
  Bun__ActiveFixture__useFixture,
  Bun__Bindgen__ActiveFixture__create,
  Bun__Bindgen__TestFixtures__create,
} from "../../model/jsc/bindgen/made.ts";
import type { CallFrame } from "../../model/jsc/call-frame.ts";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import { JSPropertyIterator } from "../../model/jsc/js-property-iterator.ts";
import { JSVALUE_UNDEFINED, type JSValue, ThrownJSValue } from "../../model/jsc/js-value.ts";
import { newJsCell2 } from "../../ptr/index.ts";
import { type BunTest, SCOPE_ID_ROOT, type ScopeChain, type ScopeId, bunTestCloneActiveStrong } from "./bun-test.ts";
import { TestContext } from "./test-context.ts";
import { type ContextParameter, ContextParameterKind, TEXT_LEFT_OUT, contextParameterOf } from "./test-context-parameter.ts";

function scopeCmp(self: Scope, other: Scope): int {
  return orderOf(self, other);
}

/** Ordered by lifetime, so `>` catches a fixture that depends on a shorter-lived one. */
const enum Scope {
  Test,
  File,
  /** Torn down at the end of the file, same as `File`. */
  Worker,
}

function scopeName(self: Scope): string {
  "use inline";
  switch (self) {
    case Scope.Test:
      return "test";
    case Scope.File:
      return "file";
    default:
      return "worker";
  }
}

const enum Kind {
  Value,
  /** `async (context, use) => { await use(value) }` */
  Use,
  /** `test.extend(name, async (context, { onCleanup }) => value)` */
  Builder,
}

class Definition implements Value {
  constructor(
    readonly name: Bytes,
    readonly kind: Kind,
    readonly auto: boolean,
    readonly scope: Scope,
    readonly dependencies: Pinned<Vec<Bytes>>,
    /** The same-named definition this one replaced. A dependency on its own name resolves to it. */
    readonly parent: usize | null,
  ) {}

  clone(): Definition {
    return new Definition(kept(this.name), this.kind, this.auto, this.scope, vecOf(this.dependencies.all().map(x => kept(x))), this.parent);
  }
}

class Override implements Value {
  constructor(
    readonly scope: ScopeId,
    readonly registrations: Pinned<Vec<usize>>,
  ) {}
}

export class TestFixtures {
  constructor(
    /** Includes replaced definitions. Each one's value or function is at the same index in `js::values`. */
    readonly definitions: Inline<Pinned<Vec<Definition>>>,
    /** `definitions[lasting..]` came from this file's `test.override()` calls, and `enterFile` drops them. */
    public lasting: usize,
    readonly registrations: Inline<Pinned<Vec<usize>>>,
    readonly overrides: Inline<Pinned<Vec<Override>>>,
    /** Started file- and worker-scoped fixtures. Each one's `ActiveFixture` is at the same index in `js::scoped`. */
    readonly scoped: Inline<Pinned<Vec<usize>>>,
    public generation: u32,
  ) {}

  /** Drops state left by an earlier file, since several files can share a helper module's fixtures. */
  enterFile(thisValue: JSValue): void {
    const generation = JestFileGeneration();
    const old = this.generation;
    this.generation = generation;
    if (old === generation) return;
    this.overrides.length = 0;
    this.scoped.length = 0;
    scopedSetCached(thisValue, JSVALUE_UNDEFINED);
    const lasting = this.lasting;
    if (this.definitions.length > lasting) {
      this.definitions.truncate(lasting);
      const values = jsValueCreateEmptyArray(lasting);
      for (let index = 0; index < lasting; index++) jsValuePutIndex(values, index >>> 0, TestFixtures.withValueOf(thisValue, index));
      valuesSetCached(thisValue, values);
    }
  }

  static withValueOf(thisValue: JSValue, definition: usize): JSValue {
    const values = valuesGetCached(thisValue);
    if (values !== null) return jsValueGetIndex(values, definition >>> 0);
    return JSVALUE_UNDEFINED;
  }

  registrationsIn(scopes: Pinned<ScopeChain>): Vec<usize> {
    const overrides = this.overrides;
    let found: Override | null = null;
    for (;;) {
      const scope = scopes.iteratorNext();
      if (scope === null) break;
      if (overrides.length === 0) break;
      const result = overrides.all().find(item => item.scope === scope.id) ?? null;
      if (result !== null) {
        found = result;
        break;
      }
    }
    return (found !== null ? found.registrations : this.registrations).clone();
  }

  static find(definitions: Lasting<Definition[]>, registrations: Lasting<usize[]>, name: Bytes): usize | null {
    "use inline";
    return registrations.find(item => isSame(definitions[item].name, name)) ?? null;
  }

  static hasScopeBeyondTest(value: JSValue): boolean {
    const this_ = TestFixtures.fromJs(value);
    return this_ !== null && this_.native.definitions.all().some(x => x.scope !== Scope.Test);
  }

  /** `test.override()` mutates `parent` for the active scope only, or for every file in a preload or when no file is `collecting`. */
  static define(
    given: [JSValue, JSValue, JSValue],
    signature: string,
    parent: JSValue,
    collecting: BunTest | null,
    isOverride: boolean,
  ): JSValue {
    const [first, second, third] = given;
    const activeScope = collecting !== null ? collecting.collection.activeScope : null;
    const isTopLevel = activeScope === null || activeScope === SCOPE_ID_ROOT;
    const parentFixtures = TestFixtures.fromJs(parent);
    const parentFixtures2 = parentFixtures !== null ? parentFixtures.native : null;
    if (parentFixtures2 !== null) parentFixtures2.enterFile(parent);
    const definitions =
      parentFixtures2 !== null ? pinned(vecOf(parentFixtures2.definitions.all().map(x => x.clone()))) : pinned(new Vec<Definition>());
    const registrations =
      parentFixtures2 !== null && collecting !== null && isOverride
        ? pinned(parentFixtures2.registrationsIn(collecting.scopesFrom(activeScope)))
        : parentFixtures2 !== null
          ? pinned(parentFixtures2.registrations.clone())
          : pinned(new Vec<usize>());
    const values = jsValueCreateEmptyArray(0);
    const end = definitions.length;
    for (let index = 0; index < end; index++) jsValuePush(values, TestFixtures.withValueOf(parent, index));
    const errors = pinned(new Vec<string>());
    const add = (name: Bytes, value: JSValue, options: JSValue, functionKind: Kind): void => {
      const replaced = TestFixtures.find(definitions.all(), registrations.all(), name);
      const scope2: [boolean, Scope] =
        replaced !== null ? [definitions.room[replaced].auto, definitions.room[replaced].scope] : [false, Scope.Test];
      let auto: boolean = scope2[0];
      let scope: Scope = scope2[1];
      if (jsValueIsObject(options)) {
        const jsValue = jsValueGet2(options, "auto");
        const givenAuto = jsValue !== null && jsValueToBoolean(jsValue);
        const given = jsValueGet2(options, "scope");
        let givenScope: Scope;
        if (given === null) {
          givenScope = Scope.Test;
        } else {
          const unknown_ = utf8BytesSlice(jsValueToUtf8(given));
          if (isText(unknown_, "test")) {
            givenScope = Scope.Test;
          } else if (isText(unknown_, "file")) {
            givenScope = Scope.File;
          } else if (isText(unknown_, "worker")) {
            givenScope = Scope.Worker;
          } else {
            errors.push(
              `${signature}: fixture ${displayed(quote(name))} has the unknown scope ${displayed(quote(unknown_))}. Expected "test", "file" or "worker"`,
            );
            givenScope = Scope.Test;
          }
        }
        if (replaced !== null && givenScope !== scope) {
          errors.push(`${signature}: fixture ${displayed(quote(name))} is already defined with the scope "${scopeName(scope)}"`);
        }
        if (replaced !== null && givenAuto !== auto) {
          errors.push(`${signature}: fixture ${displayed(quote(name))} is already defined with { auto: ${auto} }`);
        }
        auto = givenAuto;
        scope = givenScope;
      }
      if (!isTopLevel && scope !== Scope.Test) {
        errors.push(
          `${signature}: the ${scopeName(scope)}-scoped fixture ${displayed(quote(name))} cannot be defined inside describe(). Define it at the top level of the file`,
        );
      }
      let dependencies: Pinned<Vec<Bytes>> = new Vec<Bytes>();
      if (jsValueIsCallable(value)) {
        const contextParameter = contextParameterOf(value, 0);
        switch (contextParameter.kind) {
          case ContextParameterKind.Absent:
            break;
          case ContextParameterKind.Properties:
            dependencies = contextParameter.value;
            break;
          case ContextParameterKind.RestProperty:
            errors.push(`${signature}: the first parameter of fixture ${displayed(quote(name))} cannot have a rest property`);
            break;
          case ContextParameterKind.Other:
            if (contextParameter.value !== null) {
              const parameter = contextParameter.value;
              errors.push(
                `${signature}: the first parameter of fixture ${displayed(quote(name))} must be an object destructuring pattern, received ${displayed(quote(parameter))}`,
              );
              break;
            }
            if (contextParameter.value === null) {
              errors.push(`${signature}: the first parameter of fixture ${displayed(quote(name))} must be an object destructuring pattern`);
              break;
            }
            unreachable();
          case ContextParameterKind.TextLeftOut:
            errors.push(`${signature}: fixture ${displayed(quote(name))}: ${TEXT_LEFT_OUT}`);
            break;
        }
      }
      const index = definitions.length;
      definitions.push(
        new Definition(kept(name), jsValueIsCallable(value) ? functionKind : Kind.Value, auto, scope, dependencies, /* parent */ replaced),
      );
      jsValuePush(values, value);
      const all = registrations.all();
      let registered: Aim<usize> | null = null;
      for (let i = 0; i < all.length; i++) {
        if (replaced === all[i]) {
          registered = oneOf(all, i);
          break;
        }
      }
      if (registered !== null) aim<usize>(registered, index);
      else registrations.push(index);
    };
    if (jsValueIsString(first)) {
      const name = jsValueToUtf8(first);
      let options: JSValue;
      let value: JSValue;
      if (!third.isUndefined()) {
        options = second;
        value = third;
      } else if (TestFixtures.isOptions(second)) {
        options = second;
        value = jsValueCreateEmptyObject(0);
      } else {
        options = JSVALUE_UNDEFINED;
        value = second;
      }
      add(utf8BytesSlice(name), value, options, Kind.Builder);
    } else if (jsValueIsObject(first) && !jsValueIsCallable(first)) {
      const entries = pinned(JSPropertyIterator.init(jsValueToObject(first), JSPropertyIteratorOptions.new(false, true)));
      for (let item = entries.next(); item !== null; item = entries.next()) {
        const [name, value] = item;
        let options = JSVALUE_UNDEFINED;
        let jsValue = value;
        if (jsValueIsArray(jsValue) && jsValueGetLength(jsValue) >= 2n) {
          const candidate = jsValueGetIndex(jsValue, 1);
          if (TestFixtures.isOptions(candidate)) {
            options = candidate;
            jsValue = jsValueGetIndex(jsValue, 0);
          }
        }
        add(utf8BytesSlice(name.toUtf82()), jsValue, options, Kind.Use);
      }
    } else {
      throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentTypeValueOneOf("fixtures", "object or string", first));
    }
    for (const index of registrations.all()) {
      const fixture = definitions.room[index];
      for (const dependency of fixture.dependencies.all()) {
        if (
          isSame(dependency, BUILTIN[0]) ||
          isSame(dependency, BUILTIN[1]) ||
          isSame(dependency, BUILTIN[2]) ||
          isSame(dependency, BUILTIN[3]) ||
          isSame(dependency, BUILTIN[4]) ||
          isSame(dependency, BUILTIN[5]) ||
          isSame(dependency, BUILTIN[6]) ||
          isSame(dependency, BUILTIN[7])
        )
          continue;
        const found = TestFixtures.find(definitions.all(), registrations.all(), dependency);
        if (found === null) {
          errors.push(
            `${signature}: fixture ${displayed(quote(fixture.name))} depends on ${displayed(quote(dependency))}, which is not a fixture`,
          );
          continue;
        }
        if (found === index && fixture.parent === null) {
          const result = quote(fixture.name);
          errors.push(
            `${signature}: fixture ${displayed(result)} depends on itself, and there is no earlier ${displayed(result)} for it to extend`,
          );
        } else if (scopeCmp(fixture.scope, definitions.room[found].scope) > 0) {
          errors.push(
            `${signature}: the ${scopeName(fixture.scope)}-scoped fixture ${displayed(quote(fixture.name))} cannot depend on the ${scopeName(definitions.room[found].scope)}-scoped fixture ${displayed(quote(dependency))}`,
          );
        }
      }
    }
    if (errors.length !== 0) {
      if (errors.length === 1) {
        const error = errors.room[0];
        throw new ThrownJsError(jsGlobalObjectThrow(error));
      }
      const errors2 = errors.all();
      const array = jsValueCreateEmptyArray(0);
      for (const error of errors2) jsValuePush(array, jsGlobalObjectCreateErrorInstance(error));
      const error = jsGlobalObjectCreateAggregateErrorWithArray(array, `${signature}: ${errors2.length} of the fixtures cannot be used`);
      throw new ThrownJsError(jsGlobalObjectThrowValue(error));
    }
    if (isOverride && parentFixtures2 !== null) {
      const defined = definitions.length;
      parentFixtures2.definitions.become(definitions);
      valuesSetCached(parent, values);
      let scopeId: ScopeId | null;
      if (activeScope !== null) {
        const virtualmachine = bunVm();
        scopeId = !virtualmachine.isInPreload ? activeScope : null;
      } else {
        scopeId = null;
      }
      if (scopeId !== null) {
        const scope = scopeId;
        const overrides = parentFixtures2.overrides;
        overrides.retain(existing => existing.scope !== scope);
        overrides.push(new Override(scope, registrations));
      } else {
        parentFixtures2.lasting = defined;
        parentFixtures2.registrations.become(registrations);
      }
      return parent;
    }
    const lasting = definitions.length;
    const definitions2 = pinned(newJsCell2(definitions));
    const registrations2 = pinned(newJsCell2(registrations));
    const overrides = pinned(newJsCell2<Pinned<Vec<Override>>>(new Vec<Override>()));
    const scoped = pinned(newJsCell2<Pinned<Vec<usize>>>(new Vec<usize>()));
    const generation = JestFileGeneration();
    const fixtures = new TestFixtures(
      definitions2.moved(),
      lasting,
      registrations2.moved(),
      overrides.moved(),
      scoped.moved(),
      generation,
    ).toJs();
    valuesSetCached(fixtures, values);
    return fixtures;
  }

  /** As in Vitest, `[value, options]` is a tuple only if `options` has a known key. Otherwise the array is the value. */
  static isOptions(value: JSValue): boolean {
    if (!jsValueIsObject(value) || jsValueIsArray(value) || jsValueIsCallable(value)) return false;
    for (const option of ["auto", "scope", "injected"] as const) if (jsValueGet2(value, option) !== null) return true;
    return false;
  }

  /** Topologically sorts the fixtures that a callback destructuring `names` needs. */
  static order(
    definitions: Lasting<Definition[]>,
    registrations: Lasting<usize[]>,
    names: Lasting<Bytes[]>,
    inSuiteHook: boolean,
  ): Vec<usize> {
    const order = pinned(new Vec<usize>());
    const stack = pinned(new Vec<[usize, usize]>());
    for (const wanted of registrations) {
      const fixture = definitions[wanted];
      const isAuto = fixture.auto && !(inSuiteHook && fixture.scope === Scope.Test);
      if (!isAuto && !names.some(x => isSame(x, fixture.name))) continue;
      stack.push([wanted, 0]);
      for (;;) {
        const last = stack.length - 1;
        if (stack.length === 0) break;
        const [index, visited] = stack.room[last];
        stack.room[last] = [stack.room[last][0], stack.room[last][1] + 1];
        const fixture = definitions[index];
        if (order.all().includes(index)) {
          if (stack.length > 0) stack.pop();
          continue;
        }
        if (visited >= fixture.dependencies.length) {
          order.push(index);
          if (stack.length > 0) stack.pop();
          continue;
        }
        const dependency = fixture.dependencies.room[visited];
        const next = isSame(dependency, fixture.name) ? fixture.parent : TestFixtures.find(definitions, registrations, dependency);
        if (next === null) continue;
        if (stack.all().some(x => x[0] === next)) {
          let cycle: string = "";
          const all = stack.all();
          let skips = true;
          for (const item of all) {
            if (skips && item[0] !== next) continue;
            skips = false;
            const open = item[0];
            cycle += `${asUtf8(definitions[open].name)} <- `;
          }
          throw new ThrownJsError(jsGlobalObjectThrow(`Fixtures depend on each other: ${cycle}${asUtf8(definitions[next].name)}`));
        }
        stack.push([next, 0]);
      }
    }
    return order.moved();
  }

  static next(thisValue: JSValue, context: JSValue, scopes: Pinned<ScopeChain>, parameter: ContextParameter, timeout: u32): Next {
    const this_ = TestFixtures.fromJs(thisValue);
    if (this_ === null) return { kind: NextKind.Ready };
    this_.native.enterFile(thisValue);
    let bytess: Lasting<Bytes[]>;
    switch (parameter.kind) {
      case ContextParameterKind.Properties:
        bytess = parameter.value.all();
        break;
      case ContextParameterKind.Absent:
        bytess = [];
        break;
      case ContextParameterKind.RestProperty:
        throw new ThrownJsError(jsGlobalObjectThrow("The parameter that fixtures are destructured from cannot have a rest property"));
      case ContextParameterKind.Other:
        if (parameter.value !== null) {
          const parameter2 = parameter.value;
          throw new ThrownJsError(
            jsGlobalObjectThrow(
              `The parameter that fixtures are destructured from must be an object destructuring pattern, received ${displayed(quote(parameter2))}`,
            ),
          );
        }
        if (parameter.value === null)
          throw new ThrownJsError(
            jsGlobalObjectThrow("The parameter that fixtures are destructured from must be an object destructuring pattern"),
          );
        unreachable();
      case ContextParameterKind.TextLeftOut:
        throw new ThrownJsError(jsGlobalObjectThrow(TEXT_LEFT_OUT));
    }
    const testContext = TestContext.fromJs(context);
    const definitions = this_.native.definitions;
    const registrations = pinned(this_.native.registrationsIn(scopes));
    for (const index of TestFixtures.order(definitions.all(), registrations.all(), bytess, testContext === null).all()) {
      const fixture = definitions.room[index];
      const name = cloneUtf8(fixture.name);
      if (fixture.scope !== Scope.Test) {
        const all = this_.native.scoped.all();
        const started = positionFrom(0, all.length, i => all[i] === index);
        const cells = scopedGetCached(thisValue);
        const activeFixture =
          started !== null && cells !== null ? jsValueGetIndex(cells, started >>> 0) : this_.native.startScoped(thisValue, index, timeout);
        const fromJs = ActiveFixture.fromJs(activeFixture);
        if (fromJs !== null && fromJs.native.state === State.Ready) {
          jsValuePutMayBeIndex(context, name, valueGetCached(activeFixture) ?? JSVALUE_UNDEFINED);
          continue;
        }
        if (fromJs !== null && (fromJs.native.state === State.NotStarted || fromJs.native.state === State.SettingUp)) {
          return { kind: NextKind.SetUp, value: bound(activeFixture, "setUp", Bun__ActiveFixture__setUp) };
        }
        if (fromJs !== null && fromJs.native.state === State.Failed)
          throw new ThrownJsError(jsGlobalObjectThrowValue(valueGetCached(activeFixture) ?? JSVALUE_UNDEFINED));
        throw new ThrownJsError(
          jsGlobalObjectThrow(`The ${scopeName(fixture.scope)}-scoped fixture ${displayed(quote(fixture.name))} has been torn down`),
        );
      }
      if (testContext === null) {
        throw new ThrownJsError(
          jsGlobalObjectThrow(
            `The test-scoped fixture ${displayed(quote(fixture.name))} cannot be used in beforeAll(), afterAll() or aroundAll(). Give it { scope: "file" }, or use beforeEach(), afterEach() or aroundEach()`,
          ),
        );
      }
      if (testContext.native.hasFixture(index)) continue;
      if (fixture.kind === Kind.Value) {
        testContext.native.addFixture(index);
        jsValuePutMayBeIndex(context, name, TestFixtures.withValueOf(thisValue, index));
        continue;
      }
      const activeFixture = ActiveFixture.create(thisValue, context, index, timeout);
      return { kind: NextKind.SetUp, value: bound(activeFixture, "setUp", Bun__ActiveFixture__setUp) };
    }
    return { kind: NextKind.Ready };
  }

  startScoped(thisValue: JSValue, index: usize, timeout: u32): JSValue {
    const scope = this.definitions.room[index].scope;
    const context = this.scopedContext(thisValue, scope);
    const activeFixture = ActiveFixture.create(thisValue, context, index, timeout);
    const cells2 = scopedGetCached(thisValue);
    let cells: JSValue;
    if (cells2 !== null && jsValueIsArray(cells2)) {
      cells = cells2;
    } else {
      const cells2 = jsValueCreateEmptyArray(0);
      scopedSetCached(thisValue, cells2);
      cells = cells2;
    }
    jsValuePush(cells, activeFixture);
    this.scoped.push(index);
    if (this.definitions.room[index].kind === Kind.Value) {
      const activeFixturePayload = ActiveFixture.fromJs(activeFixture);
      if (activeFixturePayload !== null) {
        valueSetCached(activeFixture, TestFixtures.withValueOf(thisValue, index));
        activeFixturePayload.native.state = State.Ready;
      }
    }
    return activeFixture;
  }

  scopedContext(thisValue: JSValue, scope: Scope): JSValue {
    const context = jsValueCreateEmptyObject(0);
    const cells = scopedGetCached(thisValue);
    if (!(cells !== null && jsValueIsArray(cells))) return context;
    const all = this.scoped.all();
    for (let position = 0; position < all.length; position++) {
      const index = all[position];
      const fixture = this.definitions.room[index];
      const activeFixture = jsValueGetIndex(cells, position >>> 0);
      if (scopeCmp(fixture.scope, scope) >= 0) {
        const fromJs = ActiveFixture.fromJs(activeFixture);
        if (fromJs !== null && fromJs.native.state === State.Ready)
          jsValuePutMayBeIndex(context, cloneUtf8(fixture.name), valueGetCached(activeFixture) ?? JSVALUE_UNDEFINED);
      }
    }
    return context;
  }

  static suiteHookContext(thisValue: JSValue): JSValue {
    const this_ = TestFixtures.fromJs(thisValue);
    if (this_ !== null) {
      this_.native.enterFile(thisValue);
      return this_.native.scopedContext(thisValue, Scope.File);
    }
    return jsValueCreateEmptyObject(0);
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__TestFixtures__create(global, structure);
  }

  toJs(): JSValue {
    return jsWrapperToJs(intoJsWrapper(this, TestFixtures));
  }

  static fromJs(value: JSValue): WrapperGuard<TestFixtures> | null {
    "use inline";
    return jsTestFixturesFromJs(value);
  }
}

const enum State {
  NotStarted,
  SettingUp,
  Ready,
  Failed,
  TornDown,
}

export class ActiveFixture {
  constructor(
    readonly definition: usize,
    readonly timeout: u32,
    readonly generation: u32,
    public state: State,
  ) {}

  static create(fixtures: JSValue, context: JSValue, definition: usize, timeout: u32): JSValue {
    const generation = JestFileGeneration();
    const thisValue = new ActiveFixture(definition, timeout, generation, State.NotStarted).toJs();
    jsActiveFixtureFixturesSetCached(thisValue, fixtures);
    jsActiveFixtureContextSetCached(thisValue, context);
    return thisValue;
  }

  static cast(thisValue: JSValue): WrapperGuard<ActiveFixture> {
    "use inline";
    const classRef = jsLocalAsClassRef<ActiveFixture, typeof ActiveFixture>(thisValue, ActiveFixture);
    if (classRef === null) throw new ThrownJsError(jsGlobalObjectThrowTypeError("Expected this to be a fixture"));
    return classRef;
  }

  static ofCall(thisValue: JSValue): [WrapperGuard<ActiveFixture>, Kind] {
    const this_ = ActiveFixture.cast(thisValue);
    const kind = this_.native.withDefinition(thisValue, definition => definition.kind);
    return [this_, kind];
  }

  /** Don't read the definition after a call into JS, since `test.override()` replaces `definitions`. */
  withDefinition<R>(thisValue: JSValue, f: (a: Definition) => R): R {
    const fixtures = jsActiveFixtureFixturesGetCached(thisValue);
    const fixtures2 = fixtures !== null ? TestFixtures.fromJs(fixtures) : null;
    const definition =
      fixtures2 !== null
        ? this.definition < fixtures2.native.definitions.length
          ? fixtures2.native.definitions.room[this.definition]
          : null
        : null;
    if (definition !== null) return f(definition);
    throw new ThrownJsError(jsGlobalObjectThrowTypeError("Expected this to be a fixture"));
  }

  /** Don't read the definition after a call into JS, since `test.override()` replaces `definitions`. */
  withDefinition_2(thisValue: JSValue, f: (a: Definition) => void): void {
    const fixtures = jsActiveFixtureFixturesGetCached(thisValue);
    const fixtures2 = fixtures !== null ? TestFixtures.fromJs(fixtures) : null;
    const definition =
      fixtures2 !== null
        ? this.definition < fixtures2.native.definitions.length
          ? fixtures2.native.definitions.room[this.definition]
          : null
        : null;
    if (definition !== null) {
      f(definition);
      return;
    }
    throw new ThrownJsError(jsGlobalObjectThrowTypeError("Expected this to be a fixture"));
  }

  provide(thisValue: JSValue, definition: Definition, value: JSValue): void {
    const tearDown = bound(thisValue, "tearDown", Bun__ActiveFixture__tearDown);
    const context = jsActiveFixtureContextGetCached(thisValue) ?? JSVALUE_UNDEFINED;
    const testContext = TestContext.fromJs(context);
    let isDeferred: boolean;
    if (testContext !== null && definition.scope === Scope.Test) {
      isDeferred = testContext.native.deferFixture(context, tearDown, this.timeout);
    } else {
      let fileGeneration2 = this.generation === JestFileGeneration();
      if (fileGeneration2) {
        const activeStrong = bunTestCloneActiveStrong();
        if (activeStrong !== null) {
          const f = (buntest: Pinned<Rc<BunTest, BunTest>>): boolean => {
            try {
              return buntest.it.value.deferToFileEnd(tearDown, this.timeout);
            } finally {
              buntest.drop();
            }
          };
          fileGeneration2 = f(activeStrong);
        } else {
          fileGeneration2 = false;
        }
      }
      isDeferred = fileGeneration2;
    }
    this.state = State.Ready;
    valueSetCached(thisValue, value);
    settle(jsActiveFixtureReadyGetCached(thisValue), JSVALUE_UNDEFINED);
    if (!isDeferred) {
      this.tearDown(thisValue, definition.kind);
    } else if (definition.scope === Scope.Test) {
      const testContext = TestContext.fromJs(context);
      if (testContext !== null) {
        testContext.native.addFixture(this.definition);
        jsValuePutMayBeIndex(context, cloneUtf8(definition.name), value);
      }
    }
  }

  fail(thisValue: JSValue, error: JSValue): void {
    const old = this.state;
    this.state = State.Failed;
    const hadNoValue = old === State.SettingUp;
    valueSetCached(thisValue, error);
    if (hadNoValue) {
      settle(jsActiveFixtureReadyGetCached(thisValue), new ThrownJSValue(error));
      return;
    }
    throw new ThrownJsError(jsGlobalObjectThrowValue(error));
  }

  tearDown(thisValue: JSValue, kind: Kind): JSValue {
    this.state = State.TornDown;
    const getCached = jsActiveFixtureContextGetCached(thisValue);
    const testContext = getCached !== null ? TestContext.fromJs(getCached) : null;
    if (testContext !== null) testContext.native.removeFixture(this.definition);
    if (kind === Kind.Builder) {
      const cleanup = cleanupGetCached(thisValue);
      if (cleanup !== null) return cleanup.withCall(JSVALUE_UNDEFINED, []);
      return JSVALUE_UNDEFINED;
    }
    settle(jsActiveFixtureReleaseGetCached(thisValue), JSVALUE_UNDEFINED);
    return returnedGetCached(thisValue) ?? JSVALUE_UNDEFINED;
  }

  start(thisValue: JSValue, kind: Kind): void {
    const fixtures = jsActiveFixtureFixturesGetCached(thisValue) ?? JSVALUE_UNDEFINED;
    const function_ = TestFixtures.withValueOf(fixtures, this.definition);
    const context = jsActiveFixtureContextGetCached(thisValue) ?? JSVALUE_UNDEFINED;
    let second: JSValue;
    if (kind === Kind.Builder) {
      const helpers = jsValueCreateEmptyObject(1);
      jsValuePut<Bytes>(helpers, letters("onCleanup"), bound(thisValue, "onCleanup", Bun__ActiveFixture__onCleanup));
      second = helpers;
    } else {
      second = bound(thisValue, "use", Bun__ActiveFixture__useFixture);
    }
    const returned = function_.withCall(JSVALUE_UNDEFINED, [context, second]);
    returnedSetCached(thisValue, returned);
    if (jsValueIsObject(returned)) {
      const jsValue = jsValueGet2(returned, "then");
      const then = jsValue !== null && jsValueIsCallable(jsValue) ? jsValue : null;
      if (then !== null) {
        const reactions = bound(thisValue, "", Bun__ActiveFixture__onFulfilled);
        const reactions2 = bound(thisValue, "", Bun__ActiveFixture__onRejected);
        then.withCall(returned, [reactions, reactions2]);
        return;
      }
    }
    this.onReturned(thisValue, returned);
  }

  onReturned(thisValue: JSValue, returned: JSValue): void {
    if (this.state !== State.SettingUp) return;
    this.withDefinition_2(thisValue, definition => {
      if (definition.kind === Kind.Builder) {
        this.provide(thisValue, definition, returned);
        return;
      }
      const error = jsGlobalObjectCreateErrorInstance(`Fixture ${displayed(quote(definition.name))} returned without calling use()`);
      this.fail(thisValue, error);
    });
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ActiveFixture__create(global, structure);
  }

  toJs(): JSValue {
    return jsWrapperToJs(intoJsWrapper(this, ActiveFixture));
  }

  static fromJs(value: JSValue): WrapperGuard<ActiveFixture> | null {
    "use inline";
    return jsActiveFixtureFromJs(value);
  }
}

export const enum NextKind {
  Ready,
  /** Run this function in its own entry, then call `next` again. */
  SetUp,
}
export type Next = { readonly kind: NextKind.Ready } | { readonly kind: NextKind.SetUp; readonly value: JSValue };

const BUILTIN: Lasting<Bytes[]> = [
  letters("task"),
  letters("expect"),
  letters("signal"),
  letters("skip"),
  letters("annotate"),
  letters("onTestFinished"),
  letters("onTestFailed"),
  letters("bench"),
];

function bound(thisValue: JSValue, name: string, function_: (a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue): JSValue {
  return jsFunctionCreate(name, function_, 1, CreateJSFunctionOptions.default()).withBind(thisValue, CoreString.staticString(name), 1, []);
}

function settle(promise: JSValue | null, value: JSValue | ThrownJSValue): void {
  const promise2 = promise !== null ? promise.asPromise() : null;
  if (promise2 === null) return;
  if (!(value instanceof ThrownJSValue)) {
    jsPromiseResolve(promise2, value);
    return;
  }
  jsPromiseReject(promise2, value.error);
}

export function setUp(thisValue: JSValue): JSValue {
  const [this_, kind]: [WrapperGuard<ActiveFixture>, Kind] = ActiveFixture.ofCall(thisValue);
  // A concurrent test may have started it already.
  if (this_.native.state === State.NotStarted) {
    this_.native.state = State.SettingUp;
    jsActiveFixtureReadySetCached(thisValue, jsPromiseToJs(jsPromiseCreate()));
    const result = failureOf(() => this_.native.start(thisValue, kind), ThrownJsError);
    if (result instanceof ThrownJsError) {
      const err = result.error;
      this_.native.fail(thisValue, jsGlobalObjectTakeException(err));
    }
  }
  return jsActiveFixtureReadyGetCached(thisValue) ?? JSVALUE_UNDEFINED;
}

export function onFulfilled(thisValue: JSValue, returned: JSValue): void {
  "use inline";
  const this_ = ActiveFixture.ofCall(thisValue)[0];
  this_.native.onReturned(thisValue, returned);
}

/** The teardown entry awaits the same promise, so it reports a rejection that comes after `use()`. */
export function onRejected(thisValue: JSValue, reason: JSValue): void {
  "use inline";
  const this_ = ActiveFixture.ofCall(thisValue)[0];
  if (this_.native.state === State.SettingUp) this_.native.fail(thisValue, reason);
}

export function useFixture(thisValue: JSValue, value: JSValue): JSValue {
  const this_ = ActiveFixture.cast(thisValue);
  return this_.native.withDefinition(thisValue, definition => {
    if (this_.native.state !== State.SettingUp) {
      throw new ThrownJsError(jsGlobalObjectThrow(`use() of fixture ${displayed(quote(definition.name))} was called more than once`));
    }
    const release = jsPromiseToJs(jsPromiseCreate());
    jsActiveFixtureReleaseSetCached(thisValue, release);
    this_.native.provide(thisValue, definition, value);
    return release;
  });
}

export function onCleanup(thisValue: JSValue, cleanup: JSValue): void {
  const this_ = ActiveFixture.ofCall(thisValue)[0];
  if (!jsValueIsCallable(cleanup)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentTypeValue("cleanup", "function", cleanup));
  if (cleanupGetCached(thisValue) !== null) {
    this_.native.withDefinition_2(thisValue, definition => {
      throw new ThrownJsError(jsGlobalObjectThrow(`onCleanup() of fixture ${displayed(quote(definition.name))} was called more than once`));
    });
    return;
  }
  cleanupSetCached(thisValue, cleanup);
}

export function tearDown(thisValue: JSValue): JSValue {
  "use inline";
  const [this_, kind]: [WrapperGuard<ActiveFixture>, Kind] = ActiveFixture.ofCall(thisValue);
  return this_.native.tearDown(thisValue, kind);
}
