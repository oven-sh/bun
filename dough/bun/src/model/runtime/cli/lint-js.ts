"use on demand";
import { Buf, bytesOf32, concat, zeros } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame } from "../../../../rust/bytes.ts";
import { systemEndWithPeer } from "../../../../rust/calls.ts";
import { Ref, caught, failureOf, orNull } from "../../../../rust/core.ts";
import { u32OfFloat } from "../../../../rust/formatting.ts";
import { arrayOver, bytesIn, callInternal, functionOf, numberOf, startHostWith } from "../../../../rust/script.ts";
import { systemExit } from "../../../../rust/system.ts";
import { skipEnvFiles } from "../../../../rust/testing.ts";
import { textOfUtf8 } from "../../../../rust/texts.ts";
import { makeOnce } from "../../../../rust/threads.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { Relaxed, bitOf, catchUp, isWithThreads, letters, mostThreads, u64 } from "dough";
import { CStringList } from "../../../bun-core/c-str-list.ts";
import { codeGenerationFromStrings } from "../../../bun-core/code-generation.ts";
import { ThrownErrorError } from "../../../bun-core/error.ts";
import { split } from "../../../bun-core/string/immutable.ts";
import { type Fd, argv as bunCoreUtilArgv, argvIter } from "../../../bun-core/util.ts";
import { dropSpawnResult } from "../../../common/members.ts";
import { ThrownSpawnSysErrorError, ThrownStopped, ThrownVecU8 } from "../../../common/records.ts";
import { anyPromiseResult, anyPromiseStatus } from "../../../jsc/any-promise.ts";
import { Status } from "../../../jsc/jspromise.ts";
import { jsValueAsAnyPromise } from "../../../jsc/jsvalue.ts";
import {
  type DynWork,
  Remaining,
  Vm,
  demandAllowExtraRealm,
  demandExpect,
  demandIsWorthAnother,
  demandMayNeedRealm,
  demandNeedsRealm,
  demandNote,
  demandReportRealmNeed,
} from "../../../lint/js-plugin/engine.ts";
import { eslintPatch } from "../../../lint/js-plugin/schema.ts";
import { exit } from "../../core.ts";
import { selfExePath } from "../../core/util.ts";
import { threadPoolEachWhile_UnitUsizeFnMutFn } from "../../index.ts";
import { jsValueOf } from "../../jsc/js-value.ts";
import { INHERITED, runPluginsOfTool, virtualMachineGet, virtualMachineWaitForPromise } from "../../jsc/virtual-machine.ts";
import { wait4 } from "../../spawn-sys/posix-spawn/posix-spawn.ts";
import { LocalKey } from "../../std/thread/local.ts";
import { FileSystem } from "../../../paths/index.ts";
import { workingDirectory } from "../../../runtime/cli/check-command.ts";
import { NOT_LOADED_YET, memoryForEngines, messageOf } from "../../../runtime/cli/lint-js.ts";
import { dedicatedPool } from "../../../sema/driver/index.ts";
import { SpawnOptions, SpawnProcessStdioKind, type SpawnResult, spawnProcessPosix } from "../../../spawn-sys/spawn-process.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { File } from "../../../sys/file.ts";
import { dup, read, socketpair, write } from "../../../sys/index.ts";
import { Condition } from "../../../threading/condition.ts";
import { GuardedBy } from "../../../threading/guarded.ts";
import { POOL, create } from "../../../threading/work-pool.ts";

class ApartAsVm extends Vm {
  constructor(readonly it: Gc<Ref<Apart>>) {
    super();
  }

  call(a: u32, b: Bytes, c: (a: u32, b: Bytes, c: Pinned<Buf>) => void): Pinned<Buf> {
    return apartCall(this.it, a, b, c);
  }
}

const PATHS_A_PATH: Bytes = letters(
  '// ------------- paths -------------\n\n// A path as the other side has it, with `/`, as the system writes it, `system` being `node:path`: that is how ESLint and oxlint\n// have `context.filename`, and how `cwd` arrives.\nfunction nativePath(path, system) {\n  return system.sep === "/" ? path : path.replaceAll("/", system.sep);\n}\n\u0000// ------------- the syntax tree -------------\n//\n// `native.listen` makes the nodes of a file from the arrays that `ast.rs` describes: src/jsc/bindings/LintNodes.cpp. They are laid out\n// as the parser of the real tool lays them out: see `layouts.rs`. What is here is the deprecated properties of typescript-estree.\n\n// The nodes of the file, by their number. Empty: nobody has asked for them yet.\nlet nodes = [];\n\n// By node: the node that typescript-estree makes for a deprecated property of it.\nconst madeFor = new WeakMap();\n\n// typescript-estree converts what is behind a deprecated property a second time. So these are other nodes, and they have no `parent`:\n// nothing goes through them.\nfunction convertedAgain(value) {\n  if (value === null || typeof value !== "object" || value instanceof RegExp) return value;\n  if (Array.isArray(value)) return value.map(convertedAgain);\n  const copy = {};\n  for (const key of Reflect.ownKeys(value)) {\n    if (key === "parent") continue;\n    const descriptor = Object.getOwnPropertyDescriptor(value, key);\n    if ("value" in descriptor) descriptor.value = convertedAgain(descriptor.value);\n    Object.defineProperty(copy, key, descriptor);\n  }\n  return copy;\n}\n\nfunction makeFor(node, type, range, fields) {\n  if (madeFor.has(node)) return madeFor.get(node);\n  const at = index => {\n    const { line, column } = sourceCode.getLocFromIndex(index);\n    return { column, line };\n  };\n  const loc = { end: at(range[1]), start: at(range[0]) };\n  // As laid out as `node`, which can be from an earlier file.\n  const made =\n    "start" in node ? { type, ...fields, start: range[0], end: range[1], range, loc } : { type, ...fields, range, loc };\n  madeFor.set(node, made);\n  return made;\n}\n\n// The deprecated properties of typescript-estree: other properties by an older name, or in a node of their own. They are not\n// enumerable. The rules of typescript-eslint until version 7 read them.\nconst deprecated = {\n  ImportDeclaration: { assertions: node => node.attributes },\n  ExportNamedDeclaration: { assertions: node => node.attributes },\n  ExportAllDeclaration: { assertions: node => node.attributes },\n  ImportExpression: { attributes: node => node.options },\n  TSEnumDeclaration: {\n    members(node) {\n      if (!madeFor.has(node)) madeFor.set(node, convertedAgain(node.body.members));\n      return madeFor.get(node);\n    },\n  },\n  // A name in brackets is a parsing error.\n  TSEnumMember: { computed: () => false },\n  TSImportType: {\n    argument: node => makeFor(node, "TSLiteralType", [...node.source.range], { literal: node.source }),\n  },\n  TSMappedType: {\n    typeParameter: ({ key, constraint }, node) =>\n      makeFor(node, "TSTypeParameter", [key.range[0], constraint.range[1]], {\n        const: false,\n        constraint: convertedAgain(constraint),\n        default: undefined,\n        in: false,\n        name: convertedAgain(key),\n        out: false,\n      }),\n  },\n};\n\n// A getter and a setter for the deprecated property `key`.\nfunction deprecatedAccessors(key, get) {\n  return [\n    function () {\n      return get(this, this);\n    },\n    function (value) {\n      Object.defineProperty(this, key, { value, writable: true, enumerable: true, configurable: true });\n    },\n  ];\n}\n\nfunction defineNodes() {\n  const accessors = {};\n  for (const [name, properties] of Object.entries(deprecated)) {\n    for (const [key, get] of Object.entries(properties)) accessors[`${name}.${key}`] = deprecatedAccessors(key, get);\n  }\n  native.defineNodes(accessors);\n}\n\u0000// ------------- scopes -------------\n//\n// ESLint\'s `sourceCode.scopeManager`. `scopes.rs` sends the final answer as arrays of numbers, and `native.scopes`\n// (src/jsc/bindings/LintScopes.cpp) builds all the objects of a file in one call. What is here are the classes of `eslint-scope` and\n// of `@typescript-eslint/scope-manager` with their public methods.\n\n// What is known about the scopes of the file. `null`: nobody has asked for them yet.\nlet scopeData = null;\n\nfunction resetScopes() {\n  scopeData = null;\n}\n\n// The indices of the variables for which rules have set `eslintUsed`.\nfunction usedVariables() {\n  return native.usedVariables() ?? [];\n}\n\n// `make()`, which is only called the first time. Many files are linted without a rule that asks for scopes.\nconst once = make => {\n  let made;\n  return () => (made ??= make());\n};\n\n// ------------- `eslint-scope` -------------\n\nconst eslintScopeLayout = once(() => {\n  class Scope {\n    resolve(ident) {\n      assert(ident.type === "Identifier", "Target should be identifier.");\n      return this.references.find(it => it.identifier === ident) ?? null;\n    }\n    isStatic() {\n      return !this.dynamic;\n    }\n    isArgumentsMaterialized() {\n      return true;\n    }\n    isThisMaterialized() {\n      return true;\n    }\n    isUsedName(name) {\n      return this.set.has(name) || this.through.some(it => it.identifier.name === name);\n    }\n  }\n  class FunctionScope extends Scope {\n    isArgumentsMaterialized() {\n      if (this.block.type === "ArrowFunctionExpression") return false;\n      if (!this.isStatic()) return true;\n      const variable = this.set.get("arguments");\n      return variable.tainted || variable.references.length !== 0;\n    }\n    isThisMaterialized() {\n      return !this.isStatic() || this.thisFound;\n    }\n  }\n  const types = [\n    class GlobalScope extends Scope {},\n    class ModuleScope extends Scope {},\n    FunctionScope,\n    class FunctionExpressionNameScope extends Scope {},\n    class BlockScope extends Scope {},\n    class SwitchScope extends Scope {},\n    class CatchScope extends Scope {},\n    class WithScope extends Scope {},\n    class ForScope extends Scope {},\n    class ClassScope extends Scope {},\n    class ClassFieldInitializerScope extends Scope {},\n    class ClassStaticBlockScope extends Scope {},\n  ];\n\n  class Variable {}\n  Object.assign(Variable, {\n    CatchClause: "CatchClause",\n    Parameter: "Parameter",\n    FunctionName: "FunctionName",\n    ClassName: "ClassName",\n    Variable: "Variable",\n    ImportBinding: "ImportBinding",\n    ImplicitGlobalVariable: "ImplicitGlobalVariable",\n  });\n\n  class Definition {}\n  class ParameterDefinition extends Definition {}\n  // By the `DeclarationKind`.\n  const definitionClasses = new Array(11).fill(Definition);\n  definitionClasses[1] = ParameterDefinition;\n\n  class Reference {\n    isStatic() {\n      return !this.tainted && !!this.resolved && this.resolved.scope.isStatic();\n    }\n    isWrite() {\n      return !!(this.flag & 2);\n    }\n    isRead() {\n      return !!(this.flag & 1);\n    }\n    isReadOnly() {\n      return this.flag === 1;\n    }\n    isWriteOnly() {\n      return this.flag === 2;\n    }\n    isReadWrite() {\n      return this.flag === 3;\n    }\n  }\n  Object.assign(Reference, { READ: 1, WRITE: 2, RW: 3 });\n\n  class ScopeManager {\n    constructor(scopes, nodeToScope, declaredVariables) {\n      const { ecmaVersion, sourceType, parserOptions } = fileSettings.languageOptions;\n      this.scopes = scopes;\n      this.globalScope = scopes[0];\n      this.__nodeToScope = nodeToScope;\n      this.__currentScope = null;\n      this.__options = {\n        optimistic: false,\n        nodejsScope: parserOptions.ecmaFeatures?.globalReturn,\n        impliedStrict: parserOptions.ecmaFeatures?.impliedStrict,\n        sourceType,\n        ecmaVersion,\n        childVisitorKeys: native.visitorKeys(1),\n        fallback: node =>\n          Object.keys(node).filter(key => key !== "parent" && key !== "leadingComments" && key !== "trailingComments"),\n        ignoreEval: true,\n        jsx: parserOptions.ecmaFeatures?.jsx,\n      };\n      this.__declaredVariables = declaredVariables;\n    }\n    isGlobalReturn() {\n      return this.__options.nodejsScope || this.__options.sourceType === "commonjs";\n    }\n    isModule() {\n      return this.__options.sourceType === "module";\n    }\n    isImpliedStrict() {\n      return !!this.__options.impliedStrict;\n    }\n    isStrictModeSupported() {\n      return this.__options.ecmaVersion >= 5;\n    }\n    getDeclaredVariables(node) {\n      return this.__declaredVariables.get(node) || [];\n    }\n    acquire(node, inner) {\n      const scopes = this.__nodeToScope.get(node);\n      if (!scopes || scopes.length === 0) return null;\n      if (scopes.length === 1) return scopes[0];\n      const isIt = scope => !(scope.type === "function" && scope.functionExpressionScope);\n      return (inner ? scopes.findLast(isIt) : scopes.find(isIt)) ?? null;\n    }\n    acquireAll(node) {\n      return this.__nodeToScope.get(node);\n    }\n    release(node, inner) {\n      const scopes = this.__nodeToScope.get(node);\n      if (!scopes || !scopes.length) return null;\n      const scope = scopes[0].upper;\n      return scope ? this.acquire(scope.block, inner) : null;\n    }\n    attach() {}\n    detach() {}\n  }\n\n  return {\n    ScopeManager,\n    forNative: [types, Variable, null, definitionClasses, Reference, new Map()],\n  };\n});\n\n// ------------- `@typescript-eslint/scope-manager` -------------\n\n// The `set` of the global scope. The libraries of TypeScript can define thousands of variables, and most files ask for a few names.\n// So it is empty until something goes through it or writes to it, and then it has all of them: src/jsc/bindings/LintScopes.cpp.\nclass GlobalSet extends Map {\n  get(name) {\n    const found = super.get(name);\n    return found !== undefined ? found : native.globalVariable(name, this);\n  }\n  has(name) {\n    return super.has(name) || native.globalVariable(name, this) !== undefined;\n  }\n  set(name, value) {\n    native.addLibVariables(this);\n    return super.set(name, value);\n  }\n  delete(name) {\n    native.addLibVariables(this);\n    return super.delete(name);\n  }\n  clear() {\n    native.addLibVariables(this);\n    super.clear();\n  }\n  get size() {\n    native.addLibVariables(this);\n    return super.size;\n  }\n  keys() {\n    native.addLibVariables(this);\n    return super.keys();\n  }\n  values() {\n    native.addLibVariables(this);\n    return super.values();\n  }\n  entries() {\n    native.addLibVariables(this);\n    return super.entries();\n  }\n  forEach(callback, thisArg) {\n    native.addLibVariables(this);\n    return super.forEach(callback, thisArg);\n  }\n  [Symbol.iterator]() {\n    return this.entries();\n  }\n}\n\nconst typescriptLayout = once(() => {\n  class ScopeBase {\n    isVariableScope() {\n      return this.variableScope === this;\n    }\n  }\n  // By the `ScopeKind`.\n  const types = [\n    class GlobalScope extends ScopeBase {},\n    class ModuleScope extends ScopeBase {},\n    class FunctionScope extends ScopeBase {},\n    class FunctionExpressionNameScope extends ScopeBase {},\n    class BlockScope extends ScopeBase {},\n    class SwitchScope extends ScopeBase {},\n    class CatchScope extends ScopeBase {},\n    class WithScope extends ScopeBase {},\n    class ForScope extends ScopeBase {},\n    class ClassScope extends ScopeBase {},\n    class ClassFieldInitializerScope extends ScopeBase {},\n    class ClassStaticBlockScope extends ScopeBase {},\n    class TSModuleScope extends ScopeBase {},\n    class TSEnumScope extends ScopeBase {},\n    class TypeScope extends ScopeBase {},\n    class ConditionalTypeScope extends ScopeBase {},\n    class FunctionTypeScope extends ScopeBase {},\n    class MappedTypeScope extends ScopeBase {},\n  ];\n\n  class VariableBase {}\n  class Variable extends VariableBase {\n    get isTypeVariable() {\n      return this.defs.length === 0 || this.defs.some(def => def.isTypeDefinition);\n    }\n    get isValueVariable() {\n      return this.defs.length === 0 || this.defs.some(def => def.isVariableDefinition);\n    }\n  }\n  class ESLintScopeVariable extends VariableBase {}\n  class ImplicitLibVariable extends ESLintScopeVariable {}\n\n  class DefinitionBase {}\n  // By the `DeclarationKind`.\n  const definitionClasses = [\n    class VariableDefinition extends DefinitionBase {},\n    class ParameterDefinition extends DefinitionBase {},\n    class FunctionNameDefinition extends DefinitionBase {},\n    class ClassNameDefinition extends DefinitionBase {},\n    class CatchClauseDefinition extends DefinitionBase {},\n    class ImportBindingDefinition extends DefinitionBase {},\n    class TSEnumNameDefinition extends DefinitionBase {},\n    class TSEnumMemberDefinition extends DefinitionBase {},\n    class TSModuleNameDefinition extends DefinitionBase {},\n    class TypeDefinition extends DefinitionBase {},\n    class ImplicitGlobalVariableDefinition extends DefinitionBase {},\n  ];\n\n  // The flags of a reference, which the real one has in private fields, are in the message.\n  const flagsOf = reference => scopeData.referenceFlags[reference.$id - 1];\n  class Reference {\n    get isTypeReference() {\n      return (flagsOf(this) & 4) !== 0;\n    }\n    get isValueReference() {\n      return (flagsOf(this) & 16) !== 0;\n    }\n    isWrite() {\n      return (flagsOf(this) & 2) !== 0;\n    }\n    isRead() {\n      return (flagsOf(this) & 1) !== 0;\n    }\n    isReadOnly() {\n      return (flagsOf(this) & 3) === 1;\n    }\n    isWriteOnly() {\n      return (flagsOf(this) & 3) === 2;\n    }\n    isReadWrite() {\n      return (flagsOf(this) & 3) === 3;\n    }\n  }\n\n  class ScopeManager {\n    constructor(scopes, nodeToScope, declaredVariables) {\n      this.currentScope = null;\n      this.declaredVariables = declaredVariables;\n      this.globalScope = scopes[0];\n      this.nodeToScope = nodeToScope;\n      this.scopes = scopes;\n    }\n    isES6() {\n      return true;\n    }\n    isGlobalReturn() {\n      return fileSettings.languageOptions.parserOptions.ecmaFeatures?.globalReturn === true;\n    }\n    isImpliedStrict() {\n      return fileSettings.languageOptions.parserOptions.ecmaFeatures?.impliedStrict === true;\n    }\n    isModule() {\n      const { sourceType, parserOptions } = fileSettings.languageOptions;\n      return (parserOptions.sourceType || sourceType) === "module";\n    }\n    isStrictModeSupported() {\n      return true;\n    }\n    // typescript-eslint sorts them by `$id`, which is the order in which it makes them: what the libraries define, what the file declares\n    // as its traversal comes to it, what ESLint adds. This is not that algorithm. It takes a variable to be made where its name is, and\n    // not before the one that is before it in its scope. With the objects of typescript-eslint 8.71.1 that gives the order of the real\n    // getter in 37,525 of 37,603 files. In the others the traversal doesn\'t go by position: type parameters come after parameters.\n    get variables() {\n      const isOfLib = it => it instanceof ImplicitLibVariable;\n      const others = [];\n      this.scopes.forEach((scope, scopeIndex) => {\n        const { block } = scope;\n        const unnamed =\n          scopeIndex === 0 ? Infinity : scope.type === "function" && block.id ? block.id.range[1] : block.range[0];\n        let time = -1;\n        for (const variable of scope.variables) {\n          if (isOfLib(variable)) continue;\n          const name = variable.identifiers[0] ?? variable.defs[0]?.name;\n          time = Math.max(time, name ? name.range[0] : unnamed);\n          others.push({ variable, time, scopeIndex });\n        }\n      });\n      others.sort((a, b) => a.time - b.time || a.scopeIndex - b.scopeIndex);\n      return [...this.globalScope.variables.filter(isOfLib), ...others.map(it => it.variable)];\n    }\n    getDeclaredVariables(node) {\n      return this.declaredVariables.get(node) ?? [];\n    }\n    acquire(node, inner = false) {\n      const scopes = this.nodeToScope.get(node);\n      if (!scopes || scopes.length === 0) return null;\n      if (scopes.length === 1) return scopes[0];\n      const isIt = scope => !(scope.type === "function" && scope.functionExpressionScope);\n      return (inner ? scopes.findLast(isIt) : scopes.find(isIt)) ?? null;\n    }\n  }\n\n  return {\n    ScopeManager,\n    forNative: [types, Variable, ImplicitLibVariable, definitionClasses, Reference, new GlobalSet()],\n    // oxlint has no libraries, so nothing is made on demand.\n    forOxlint: [types, Variable, ImplicitLibVariable, definitionClasses, Reference, new Map()],\n  };\n});\n\n// oxlint\'s `sourceCode.scopeManager`: one object for all files, which analyzes the file being linted when something is asked of it.\nconst oxlintScopeManager = Object.freeze({\n  get scopes() {\n    return scopeManager().scopes;\n  },\n  get globalScope() {\n    return scopeManager().globalScope;\n  },\n  getDeclaredVariables(node) {\n    return scopeManager().getDeclaredVariables(node);\n  },\n  acquire(node, inner) {\n    return scopeManager().acquire(node, inner);\n  },\n});\n\n// Analyzes the file, if nothing has yet. With oxlint, rules get `oxlintScopeManager` in the place of what it returns.\nfunction scopeManager() {\n  if (scopeData !== null) return scopeData.manager;\n  program();\n  const layout = fileDialect === 1 ? eslintScopeLayout() : typescriptLayout();\n  const names =\n    globalNames.get(fileSettings) ?? globalNames.set(fileSettings, Object.keys(fileSettings.globals)).get(fileSettings);\n  const made = native.scopes(fileSettings.freezes ? layout.forOxlint : layout.forNative, names, fileDialect === 0);\n  const { 0: listed, 1: nodeToScope, 2: declaredVariables, 3: referenceFlags, 4: explicitGlobals } = made;\n  scopeData = { manager: new layout.ScopeManager(listed, nodeToScope, declaredVariables), referenceFlags };\n  native.setScopeManager(scopeData.manager);\n  // The comments are tokens, which are made here.\n  const commentAt = start => sourceCode.getTokenByRangeStart(start, { includeComments: true });\n  for (let i = 0; i < explicitGlobals.length; i += 2) {\n    explicitGlobals[i].eslintExplicitGlobalComments = explicitGlobals[i + 1].map(commentAt);\n  }\n  return scopeData.manager;\n}\n\n// By the settings of a file: the names of the configured globals.\nconst globalNames = new WeakMap();\n\u0000// ------------- processors -------------\n//\n// ESLint\'s `processor`: it takes blocks of code out of a file, and maps what is reported about them back. Only the object\n// itself is loaded. The other side lints the blocks.\n\nconst PREPROCESS = 10;\nconst POSTPROCESS = 11;\nconst LOAD_PROCESSOR = 12;\n\nconst NEEDS_PROCESSOR = "3";\n\n// By id: `{ preprocess, postprocess, supportsAutofix }`.\nconst processors = new Map();\n\n// The objects that the configuration file at `path` exports.\nasync function configObjects(path) {\n  let exported = configurations.get(path);\n  if (exported === undefined) {\n    exported = (await load(pathToFileURL(path).href)).default;\n    if (typeof exported === "function") exported = exported();\n    exported = [await exported].flat(Infinity);\n    configurations.set(path, exported);\n  }\n  return exported;\n}\n\n// `location`: what `locateProcessor` in `evaluate-eslint.js` says.\nasync function loadProcessor([id, location]) {\n  const started = performance.now();\n  let processor;\n  if (location.name !== undefined) {\n    processor = (await locatedPlugin(location.plugin, location.prefix)).processors[location.name];\n  } else if (location.object !== undefined) processor = await locatedPlugin(location.object, null);\n  else processor = (await configObjects(location.config))[location.index].processor;\n  loadingTime += performance.now() - started;\n  const { preprocess, postprocess, supportsAutofix } = processor;\n  processors.set(id, { preprocess, postprocess, supportsAutofix: Boolean(supportsAutofix) });\n  return DONE;\n}\n\n// The message: the id of the processor and the length of the path, then the path, then `rest`.\nfunction readForProcessor() {\n  const { 0: id, 1: pathLength } = messageWords(2);\n  return {\n    processor: processors.get(id),\n    name: messageText(8, 8 + pathLength),\n    rest: messageText(8 + pathLength),\n  };\n}\n\n// ESLint\'s `preprocessSync`. Returns `[supportsAutofix, blocks]`, a block being its text, or its path and its text, or\n// `[null, message]`.\nfunction preprocess() {\n  const { processor, name, rest: code } = readForProcessor();\n  if (processor === undefined) return NEEDS_PROCESSOR;\n  let blocks;\n  try {\n    blocks = processor.preprocess(code, name);\n  } catch (error) {\n    const message = `Preprocessing error: ${error.message.replace(/^line \\d+:/iu, "").trim()}`;\n    const problem = { ruleId: null, fatal: true, severity: 2, message, line: error.lineNumber, column: error.column };\n    return DONE + JSON.stringify([null, problem]);\n  }\n  if (typeof blocks.then === "function") throw new Error("Unsupported: Preprocessor returned a promise.");\n  const described = blocks.map((block, i) =>\n    typeof block === "string" ? block : [nodePath.join(name, `${i}_${block.filename}`), block.text],\n  );\n  return DONE + JSON.stringify([processor.supportsAutofix, described]);\n}\n\n// ESLint\'s `postprocessSync`.\nfunction postprocess() {\n  const { processor, name, rest: lists } = readForProcessor();\n  if (processor === undefined) return NEEDS_PROCESSOR;\n  return DONE + JSON.stringify(processor.postprocess(JSON.parse(lists), name));\n}\n\n// What `handle` does with the kinds of calls from `PREPROCESS` on.\nfunction handleForProcessor(kind) {\n  try {\n    if (kind === PREPROCESS) return preprocess();\n    if (kind === POSTPROCESS) return postprocess();\n    return loadProcessor(askForJson(MESSAGE)).catch(error => FAILED + describeLoadError(error));\n  } catch (error) {\n    return FAILED + messageOf(error);\n  }\n}\n\u0000// ------------- ESLint\'s own `Linter` -------------\n//\n// A file for which an `eslint.config.js` has a `language` other than JavaScript, or a parser that makes a tree of its own, is linted\n// by the `Linter` of the `eslint` that the project has installed. It is given a configuration that is made here, of what the other\n// side has found to be configured for the file and of the few objects that this takes: the parser, the plugin that has the\n// language, the rules that are on. The configuration file is not run.\n\nconst LINT_WITH_ESLINT = 20;\nconst CONFIGURE_ESLINT = 21;\n\nconst NEEDS_ESLINT_CONFIGURATION = "4";\nconst NOT_INSTALLED = "5";\n\n// By the directory that it is looked for from: `{ Linter, FlatConfigArray }`, or `null` if it is not installed. `FlatConfigArray`,\n// which the package does not export, is `null` if it is not where it has been since ESLint 8.21.\nconst eslintPackages = new Map();\n\nfunction eslintFrom(directory) {\n  let found = eslintPackages.get(directory);\n  if (found !== undefined) return found;\n  const started = performance.now();\n  const from = createRequire(nodePath.join(directory, "noop.js"));\n  let root = null;\n  try {\n    root = nodePath.dirname(from.resolve("eslint/package.json"));\n  } catch {}\n  found = null;\n  if (root !== null) {\n    found = { Linter: from("eslint").Linter, FlatConfigArray: null };\n    try {\n      found.FlatConfigArray =\n        require(nodePath.join(root, "lib", "config", "flat-config-array.js")).FlatConfigArray ?? null;\n    } catch {}\n  }\n  loadingTime += performance.now() - started;\n  eslintPackages.set(directory, found);\n  return found;\n}\n\n// What stands for the plugin at `location` in a configuration. `rules`: by their names, the modules that export the rules\n// themselves. The plugin is loaded for what else is asked of it. `loaded`: it is loaded already.\nfunction pluginFor(location, rules, loaded) {\n  let plugin = loaded;\n  const whole = () => {\n    if (plugin === undefined) {\n      plugin = null;\n      // Not one that only the configuration file has, or that awaits something: these are loaded before.\n      if (location.module !== undefined) plugin = ruleAt(location) ?? null;\n    }\n    return plugin;\n  };\n  const ruleCalled = name => (Object.hasOwn(rules, name) ? ruleAt(rules[name]) : undefined) ?? whole()?.rules?.[name];\n  return {\n    get meta() {\n      return whole()?.meta;\n    },\n    get languages() {\n      return whole()?.languages;\n    },\n    get processors() {\n      return whole()?.processors;\n    },\n    rules: new Proxy({}, { get: (_, name) => ruleCalled(name), has: (_, name) => ruleCalled(name) !== undefined }),\n  };\n}\n\n// ESLint\'s `normalizePackageName(name, "eslint-plugin")`.\nfunction longPluginName(name) {\n  const normalized = name.replaceAll("\\\\", "/");\n  if (normalized.startsWith("@")) {\n    if (/^@[^/]+$/u.test(normalized)) return `${normalized}/eslint-plugin`;\n    const [scope, rest] = normalized.split("/");\n    return rest.startsWith("eslint-plugin") ? normalized : `${scope}/eslint-plugin-${rest}`;\n  }\n  return normalized.startsWith("eslint-plugin-") ? normalized : `eslint-plugin-${normalized}`;\n}\n\n// Converts a `[[lint.overrides]]` pattern to a `Bun.Glob` pattern, like `Pattern::of_bunfig` in src/glob/pattern.rs.\nfunction bunfigGlob(pattern) {\n  // Leading `!`s negate the whole pattern, so they stay in front. The `!` of `!(a|b)` starts a group instead.\n  const bangs = /^!*/u.exec(pattern)[0].length;\n  const negations = bangs > 0 && pattern[bangs] === "(" ? bangs - 1 : bangs;\n  const rest = pattern.slice(negations);\n  // A pattern without a slash matches the file name in any directory.\n  const anywhere = rest.startsWith("./") ? rest.slice(2) : rest.includes("/") ? rest : `**/${rest}`;\n  return pattern.slice(0, negations) + anywhere;\n}\n\n// Builds one matcher function from the globs of a `[[lint.overrides]]` entry, which are relative to `base`. ESLint calls it with\n// an absolute path. It uses Bun\'s globs, so these files match the same overrides as the files Bun lints itself.\nfunction bunfigMatcher(patterns, base) {\n  const globs = patterns.map(it => new Bun.Glob(bunfigGlob(it)));\n  return file => {\n    const relative = nodePath.relative(base, file).replaceAll("\\\\", "/");\n    const isInside = relative !== ".." && !relative.startsWith("../") && !nodePath.isAbsolute(relative);\n    return isInside && globs.some(it => it.match(relative));\n  };\n}\n\n// Rewrites an ESLint ignore pattern that is relative to the directory `from` so that it\'s relative to `to`.\nfunction movedPattern(pattern, from, to) {\n  const bang = pattern.startsWith("!") ? "!" : "";\n  const rest = pattern.slice(bang.length).replace(/^\\.\\//u, "");\n  const down = nodePath.relative(to, from).replaceAll("\\\\", "/");\n  // A pattern that starts with a slash never matches, whatever it\'s relative to.\n  if (down === "" || rest.startsWith("/")) return pattern;\n  if (!down.startsWith("..")) return `${bang}${down}/${rest}`;\n  // `to` is below `from`. A pattern that doesn\'t lead into `to` keeps its `../`, so it matches nothing there.\n  const up = `${nodePath.relative(from, to).replaceAll("\\\\", "/")}/`;\n  if (rest.startsWith("**/")) return pattern;\n  return rest.startsWith(up) ? bang + rest.slice(up.length) : `${bang}${down}/${rest}`;\n}\n\n// Prepares a config object that the command line or bunfig.toml adds. Its plugins and parser arrive as names. Its `basePath` says\n// what its patterns are relative to, if that isn\'t `arrayBase`, the base path of the config array. ESLint only knows `basePath`\n// in config objects since 9.30 and rejects unknown keys, so the key is never passed on.\nasync function reviveOverride(object, arrayBase) {\n  const resolve = createRequire(nodePath.join(cwd, "noop.js")).resolve;\n  const importFrom = async name => load(pathToFileURL(resolve(name)).href);\n  const { $globsOfBun: isOfBunfig, $jsPlugins: located = {}, basePath = arrayBase, ...revived } = object;\n  if (isOfBunfig) {\n    revived.files = [bunfigMatcher(object.files, basePath)];\n    if (object.ignores !== undefined) revived.ignores = [bunfigMatcher(object.ignores, basePath)];\n  } else if (object.ignores !== undefined) {\n    revived.ignores = object.ignores.map(it => movedPattern(it, basePath, arrayBase));\n  }\n  if (object.plugins !== undefined) {\n    revived.plugins = {};\n    for (const [prefix, name] of Object.entries(object.plugins)) {\n      if (located[prefix] !== undefined) {\n        revived.plugins[prefix] = await locatedPlugin(located[prefix], prefix);\n        continue;\n      }\n      let module;\n      try {\n        module = await importFrom(longPluginName(name));\n      } catch (error) {\n        if (error?.code !== "MODULE_NOT_FOUND") throw error;\n        throw new Error(\n          `${longPluginName(name)} is not installed\\n  bun lint has the rules of "${prefix}" built in, but some of your files go to the installed ESLint, which needs the package`,\n        );\n      }\n      if (!("default" in module)) {\n        throw new Error(\n          `"${longPluginName(name)}" cannot be used with the \\`--plugin\\` option because its default module does not provide a \\`default\\` export`,\n        );\n      }\n      revived.plugins[prefix] = module.default;\n    }\n  }\n  if (typeof object.languageOptions?.parser === "string") {\n    const module = await importFrom(object.languageOptions.parser);\n    revived.languageOptions = { ...object.languageOptions, parser: module.default ?? module };\n  }\n  return revived;\n}\n\n// ESLint\'s `calculateConfigArray`: all of the configuration file, for a file whose configuration has what only JavaScript can say.\n// `file`: `null` under `--no-config-lookup`.\nasync function wholeConfiguration({ FlatConfigArray }, { file, basePath, ignores, added }) {\n  // Of an array that is only an array the `Linter` makes one for each file.\n  const configs = FlatConfigArray === null ? [] : new FlatConfigArray([], { basePath, shouldIgnore: ignores });\n  if (file !== null) {\n    // It can be a promise, as that of @antfu/eslint-config.\n    const exported = await (await load(pathToFileURL(file).href)).default;\n    if (Array.isArray(exported)) configs.push(...exported);\n    else if (exported !== undefined) configs.push(exported);\n  }\n  // The `Linter` turns a plain array into a config array whose base path is its `cwd`.\n  const arrayBase = FlatConfigArray === null ? cwd : basePath;\n  for (const object of added) configs.push(await reviveOverride(object, arrayBase));\n  await configs.normalize?.();\n  if (configs.getConfig === undefined) return configs;\n  return Object.assign([], { getConfig: name => withoutProcessor(configs.getConfig(name)) });\n}\n\n// By configuration: the same without its `processor`.\nconst withoutProcessors = new WeakMap();\n\n// The other side calls the processors, as it does for the files that it lints itself: the `Linter` would call them once more.\nfunction withoutProcessor(config) {\n  if (config?.processor === undefined) return config;\n  if (!withoutProcessors.has(config)) {\n    const get = (_, key) => {\n      const value = key === "processor" ? undefined : config[key];\n      return typeof value === "function" ? value.bind(config) : value;\n    };\n    withoutProcessors.set(config, new Proxy(config, { get }));\n  }\n  return withoutProcessors.get(config);\n}\n\n// The configuration of a file. `object`: what is configured for it, as far as that is JSON. `plugins`: by prefix\n// `{ location, rules, isNeeded }`.\nasync function builtConfiguration({ FlatConfigArray }, { basePath }, { object, parser, plugins }) {\n  const config = { ...object, files: [() => true], plugins: {} };\n  // What is as it is without being said is not said: ESLint knows `reportUnusedInlineConfigs` since 9.19, `language` since 9.5.\n  const { reportUnusedInlineConfigs, ...linterOptions } = object.linterOptions;\n  if (reportUnusedInlineConfigs === 0) config.linterOptions = linterOptions;\n  if (object.language === "@/js") delete config.language;\n  for (const [prefix, { location, rules, isNeeded }] of Object.entries(plugins)) {\n    await importAll(Object.values(rules).map(it => it.module));\n    const loaded = isNeeded ? await locatedPlugin(location, prefix) : undefined;\n    config.plugins[prefix] = pluginFor(location, rules, loaded);\n  }\n  if (parser !== null)\n    config.languageOptions = { ...object.languageOptions, parser: await locatedPlugin(parser, null) };\n  if (FlatConfigArray === null) return [config];\n  const configs = new FlatConfigArray([config], { basePath });\n  await configs.normalize();\n  const merged = configs.getConfig(nodePath.join(basePath, "file"));\n  // The `Linter` only asks for the configuration of the file.\n  return Object.assign([], { getConfig: () => merged });\n}\n\n// By id: `{ linter, configs, options }`.\nconst eslintConfigurations = new Map();\n\n// `run`: what is the same for all files of a configuration file. `built`: `null` if the file needs all of that.\nasync function configureEslint([id, run, built]) {\n  const eslint = eslintFrom(run.from);\n  if (eslint === null) return NOT_INSTALLED;\n  const started = performance.now();\n  const configs = await (built === null ? wholeConfiguration(eslint, run) : builtConfiguration(eslint, run, built));\n  loadingTime += performance.now() - started;\n  const options = { ...run, aboutLayout: new Set(run.aboutLayout) };\n  eslintConfigurations.set(id, { linter: new eslint.Linter({ cwd, configType: "flat" }), configs, options });\n  return DONE;\n}\n\n// ESLint\'s `getShorthandName(name, "eslint-plugin")`.\nfunction shortPluginName(name) {\n  if (name.startsWith("@")) {\n    const whole = /^(@[^/]+)\\/eslint-plugin$/u.exec(name);\n    if (whole) return whole[1];\n    const scoped = /^(@[^/]+)\\/eslint-plugin-(.+)$/u.exec(name);\n    return scoped ? `${scoped[1]}/${scoped[2]}` : name;\n  }\n  return name.startsWith("eslint-plugin-") ? name.slice("eslint-plugin-".length) : name;\n}\n\n// `config.getRuleDefinition(ruleId)`, which the configurations of ESLint have since 9.24: before, its `getRuleFromConfig`.\nfunction ruleDefinition(config, ruleId) {\n  if (config.getRuleDefinition !== undefined) return config.getRuleDefinition(ruleId);\n  const slash = ruleId.lastIndexOf("/");\n  return config.plugins?.[slash === -1 ? "@" : ruleId.slice(0, slash)]?.rules?.[ruleId.slice(slash + 1)];\n}\n\n// ESLint\'s `getOrFindUsedDeprecatedRules`, by the configuration of a file.\nconst usedDeprecatedRules = new WeakMap();\n\nfunction deprecatedRulesOf(config) {\n  let used = usedDeprecatedRules.get(config);\n  if (used !== undefined) return used;\n  used = [];\n  for (const [ruleId, setting] of Object.entries(config.rules ?? {})) {\n    const severity = Array.isArray(setting) ? setting[0] : setting;\n    if (severity === 0 || severity === "off") continue;\n    const meta = ruleDefinition(config, ruleId)?.meta;\n    if (!meta?.deprecated) continue;\n    const isObject = typeof meta.deprecated === "object";\n    let replacedBy = meta.replacedBy || [];\n    if (isObject) {\n      const replacements = Array.isArray(meta.deprecated.replacedBy) ? meta.deprecated.replacedBy : [];\n      replacedBy = replacements.map(it => {\n        if (typeof it !== "object" || it === null) return "";\n        const plugin = it.plugin?.name;\n        const rule = it.rule?.name;\n        return `${typeof plugin === "string" ? `${shortPluginName(plugin)}/` : ""}${typeof rule === "string" ? rule : ""}`;\n      });\n    }\n    used.push({ ruleId, replacedBy, info: isObject ? meta.deprecated : undefined });\n  }\n  usedDeprecatedRules.set(config, used);\n  return used;\n}\n\nconst WITHOUT_FIXES = 1;\n\n// Whether a message is of one of the rules `aboutLayout`, or says that a comment which disables nothing but them does nothing.\nfunction isAboutLayout({ ruleId, message }, aboutLayout) {\n  if (ruleId !== null) return aboutLayout.has(ruleId);\n  const names =\n    /^Unused eslint-\\w+ directive \\(.* (?:from|for) (\'.*\')\\)\\.$/u.exec(message)?.[1].match(/\'[^\']+\'/gu) ?? [];\n  return names.length > 0 && names.every(it => aboutLayout.has(it.slice(1, -1)));\n}\n\n// ESLint\'s `verifyText`, without the fixing, which the other side does. The message: `flags`, the id of the configuration, the length\n// of the path and of what it starts with that is the path of the file on disk, then the path, then the text.\nfunction lintWithEslint() {\n  const { 0: flags, 1: id, 2: pathLength, 3: physicalLength } = messageWords(4);\n  const configuration = eslintConfigurations.get(id);\n  if (configuration === undefined) return NEEDS_ESLINT_CONFIGURATION;\n  const { linter, configs, options } = configuration;\n  const name = messageText(16, 16 + pathLength);\n  const how = {\n    allowInlineConfig: options.allowInlineConfig,\n    filename: name,\n  };\n  if (configs.getConfig !== undefined) how.filterCodeBlock = block => configs.getConfig(block) !== undefined;\n  // The rules about layout do not run here either.\n  how.ruleFilter = ({ ruleId, severity }) =>\n    !options.aboutLayout.has(ruleId) && (!options.onlyErrors || severity === 2);\n  if (physicalLength !== pathLength) how.physicalFilename = messageText(16, 16 + physicalLength);\n  if ((flags & WITHOUT_FIXES) !== 0) how.disableFixes = true;\n  // The `Linter` of ESLint 8 knows no `ruleFilter`: there they have run.\n  const isKept = it => !isAboutLayout(it, options.aboutLayout);\n  const messages = linter.verify(messageText(16 + pathLength), configs, how).filter(isKept);\n  const suppressed = linter.getSuppressedMessages().filter(isKept);\n  const config = configs.getConfig?.(name);\n  return DONE + JSON.stringify([messages, suppressed, config === undefined ? [] : deprecatedRulesOf(config)]);\n}\n\n// What `handle` does with the kinds of calls from `LINT_WITH_ESLINT` on.\nfunction handleForEslint(kind) {\n  const failed = error => FAILED + messageOf(error);\n  try {\n    return kind === LINT_WITH_ESLINT ? lintWithEslint() : configureEslint(askForJson(MESSAGE)).catch(failed);\n  } catch (error) {\n    return failed(error);\n  }\n}\n\u0000// ------------- the project\'s own Prettier -------------\n//\n// `bun fmt` hands a file in a language that only a plugin of Prettier reads to the `prettier` that the project has installed.\n// Prettier reads the configuration file itself, so what it has for the plugin counts. The other side says which file that is.\n\nconst FORMAT_WITH_PRETTIER = 30;\n\n// `error.message` of what `prettier.format` has thrown.\nconst MESSAGE_OF_PRETTIER = "7";\n\n// By the directory that it is looked for from: the package, or `null` if it is not installed.\nconst prettierPackages = new Map();\n\nfunction prettierFrom(directory) {\n  let found = prettierPackages.get(directory);\n  if (found !== undefined) return found;\n  const started = performance.now();\n  const from = createRequire(nodePath.join(directory, "noop.js"));\n  found = null;\n  try {\n    from.resolve("prettier/package.json");\n    found = from("prettier");\n  } catch {}\n  loadingTime += performance.now() - started;\n  prettierPackages.set(directory, found);\n  return found;\n}\n\n// `getOptionsForFile` of Prettier\'s command line, and `format`. The message: the length of what follows as JSON, that, the text.\n// The JSON: `path`, or `null` for text that has no file name, `config`: the configuration file, or `null`, `usesConfig`: not `--no-config`, `editorconfig`, `flags`: the options\n// that the command line sets, `precedence`: `--config-precedence`, `looksAtStdin`: the text is standard input, with `--check` or\n// `--list-different`.\nasync function formatWithPrettier() {\n  const headLength = messageWords(1)[0];\n  const { path, config, usesConfig, editorconfig, flags, precedence, looksAtStdin } = JSON.parse(\n    messageText(4, 4 + headLength),\n  );\n  const text = messageText(4 + headLength);\n  const prettier = prettierFrom(cwd);\n  if (prettier === null) return NOT_INSTALLED;\n  // As Prettier\'s command line has them, which plugins see.\n  const filepath = path === null ? undefined : nativePath(path, nodePath);\n  const configFile = config === null ? undefined : nativePath(config, nodePath);\n  const ofFiles = usesConfig ? await prettier.resolveConfig(filepath, { config: configFile, editorconfig }) : null;\n  let options = { ...ofFiles, ...flags };\n  if (precedence === "file-override") options = { ...flags, ...ofFiles };\n  if (precedence === "prefer-file") options = ofFiles ?? flags;\n  try {\n    return DONE + (await prettier.format(text, { ...options, filepath }));\n  } catch (error) {\n    if (!looksAtStdin) throw error;\n    // As `listDifferent` of Prettier\'s command line shows it.\n    return MESSAGE_OF_PRETTIER + error.message;\n  }\n}\n\n// What `handle` does with the kinds of calls from `FORMAT_WITH_PRETTIER` on.\nfunction handleForPrettier() {\n  // As `handleError` of Prettier\'s command line shows it.\n  return formatWithPrettier().catch(error => FAILED + messageOf(error, it => (it?.loc ? it : (it?.stack ?? it))));\n}\n\u0000// Portions of this file are copied from ESLint, which is under the MIT License:\n//\n// Copyright OpenJS Foundation and other contributors, <www.openjsf.org>\n//\n// Permission is hereby granted, free of charge, to any person obtaining a copy\n// of this software and associated documentation files (the "Software"), to deal\n// in the Software without restriction, including without limitation the rights\n// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell\n// copies of the Software, and to permit persons to whom the Software is\n// furnished to do so, subject to the following conditions:\n//\n// The above copyright notice and this permission notice shall be included in\n// all copies or substantial portions of the Software.\n//\n// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\n// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\n// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\n// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\n// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\n// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN\n// THE SOFTWARE.\n\n// ------------- the program -------------\n//\n// It is the body of a function of `require`, of `load`, which is `import()`, and of `native`: the functions of\n// src/jsc/bindings/Lint*.cpp. With `native.askText(kind, details, start, end)` and `native.askWords(kind, details, count)` it asks the\n// other side for something and reads the answer where it is.\n//\n// It returns `handle`, which the other side calls. See `wire.rs` for what is said. All of it is synchronous but for loading\n// a plugin.\n\n// The program is ASCII, so that it\'s parsed as one byte per character. It loads no module that it may not need: each costs millions\n// of instructions in every realm.\nconst { pathToFileURL } = Bun;\nconst nodeModule = require("node:module");\nconst { createRequire } = nodeModule;\nconst nodePath = require("node:path");\nconst { realpathSync } = require("node:fs");\n\n// Rules ask which modules are built in, to tell them from packages. They mean Node.js, where `undici` and `ws` are packages. The\n// same is in `evaluate-start.js`.\n{\n  const isOfBun = name => /^bun(?::|$)/.test(name) || name === "undici" || name === "ws";\n  const { isBuiltin } = nodeModule;\n  nodeModule.builtinModules = nodeModule.builtinModules.filter(name => !isOfBun(name));\n  nodeModule.isBuiltin = name => !isOfBun(name) && isBuiltin(name);\n}\n\nfunction assert(condition, message) {\n  if (!condition) throw new Error(message);\n}\n\n// What a plugin has thrown, as text. To read it runs code of the plugin, which can throw again.\nfunction messageOf(error, read = it => it?.message ?? it) {\n  try {\n    return String(read(error));\n  } catch (second) {\n    try {\n      return String(second?.message ?? second);\n    } catch {\n      return "An exception was thrown.";\n    }\n  }\n}\n\n// oxlint\'s `getErrorMessage`, without the stack frames: V8\'s `error.stack` starts with `String(error)`.\nfunction saidByOxlint(error) {\n  try {\n    if (error instanceof Error) return Error.prototype.toString.call(error);\n  } catch {}\n  return "Unknown error";\n}\n\n// ESLint\'s `createRuleListeners` catches what `create` throws and puts the rule into its message: the other side does that where\n// the line is "create". `ex.message = ..` throws itself if `ex` is no object, and these are V8\'s words for it.\nfunction thrownInCreate(error) {\n  if (error === undefined || error === null)\n    return [null, `Cannot read properties of ${error} (reading \'message\')`, null];\n  if (typeof error !== "object" && typeof error !== "function") {\n    return [null, `Cannot create property \'message\' on ${typeof error} \'${String(error)}\'`, null];\n  }\n  return [currentRule.position, messageOf(error, it => `${it.message}`), "create"];\n}\n\nconst LOAD = 1;\nconst LINT = 2;\nconst LOAD_SETTINGS = 3;\n\nconst DONE = "0";\nconst FAILED = "1";\nconst NEEDS_PLUGINS = "2";\nconst NEEDS_SETTINGS = "6";\n\n// The content of the message that is being handled.\nconst MESSAGE = 0;\nconst START = 1;\nconst SETTINGS = 2;\nconst CONFIGURED = 3;\nconst SELECTORS = 4;\nconst LOADED = 10;\nconst PRINTED = 19;\n\n// What `evaluate-eslint.js` has written for a `RegExp`, and `write_option` for `NaN`.\nconst revive = (_, value) =>\n  Array.isArray(value?.$regexp) ? new RegExp(...value.$regexp) : value?.$number === "NaN" ? NaN : value;\n\n// The first `count` words of the message that is being handled.\nfunction messageWords(count) {\n  return native.askWords(MESSAGE, "", count);\n}\n\n// The text that the bytes from `start` to `end` of it are in UTF-8. Without `end`: to where it ends.\nfunction messageText(start, end) {\n  return native.askText(MESSAGE, "", start, end);\n}\n\nfunction askForJson(kind, details) {\n  const json = native.askText(kind, details);\n  return json.includes(\'"$regexp"\') || json.includes(\'"$number"\') ? JSON.parse(json, revive) : JSON.parse(json);\n}\n\n// ------------- plugins -------------\n\nlet cwd = "";\n// The rules of the plugins that are loaded: `{ plugin, name }`, by the number that the other side knows them by.\nconst rules = [];\n// The positions of the plugins whose rules are in `rules`.\nconst loadedPlugins = new Set();\n// By where they are, as JSON: `{ name, plugin }` of the plugins that were ever loaded.\nconst pluginsByLocation = new Map();\n\n// JSON, or `undefined` for what is not.\nfunction asJson(value) {\n  try {\n    return JSON.parse(stringify(value));\n  } catch {\n    return undefined;\n  }\n}\n\n// `JSON.stringify` that keeps an infinite number, which default options have: as a number too large for a double.\nfunction stringify(value) {\n  let hasInfinity = false;\n  const json = JSON.stringify(value, (_, it) => {\n    if (it !== Infinity && it !== -Infinity) return it;\n    hasInfinity = true;\n    return it > 0 ? "\\0+Infinity" : "\\0-Infinity";\n  });\n  return hasInfinity\n    ? // A quote inside a string has a backslash before it.\n      json.replace(/(?<=^|[[,:])"\\\\u0000([+-])Infinity"/g, (_, sign) => (sign === "+" ? "1e999" : "-1e999"))\n    : json;\n}\n\n// What the configuration files that were needed to find a plugin export, by their paths.\nconst configurations = new Map();\n\n// What is at `path` in what a module exports. Of an ES module that exports something as "module.exports", `require` returns only\n// that, which is also what it exports as `default`.\nfunction exportedAt(exported, path) {\n  let found = exported;\n  for (const name of path) {\n    const inner = found?.[name];\n    if (inner !== undefined || name !== "default") found = inner;\n  }\n  return found;\n}\n\n// The plugin that an `eslint.config.js` has under `prefix`, and that is where `evaluate-eslint.js` says.\nasync function locatedPlugin(location, prefix) {\n  // `--rulesdir`: a file for each rule, and no module that exports them all.\n  if (location.rules !== undefined) {\n    return { rules: Object.fromEntries(Object.entries(location.rules).map(([name, file]) => [name, require(file)])) };\n  }\n  if (location.module !== undefined) {\n    // As `require.cache` has it, which is where it was found.\n    let found;\n    try {\n      found = require(location.module);\n    } catch {\n      // A module that awaits something.\n      found = await load(pathToFileURL(location.module).href);\n    }\n    found = exportedAt(found, location.export);\n    // The configuration file can have put it there: `merge(...tseslint.configs.recommended, other)` changes what the module exports.\n    if ((found !== null && typeof found === "object") || location.else === undefined) return found;\n    return locatedPlugin(location.else, prefix);\n  }\n  let exported = configurations.get(location.config);\n  if (exported === undefined) {\n    exported = (await load(pathToFileURL(location.config).href)).default;\n    if (typeof exported === "function") exported = exported();\n    exported = [await exported].flat(Infinity);\n    configurations.set(location.config, exported);\n  }\n  return exported[location.index].plugins[prefix];\n}\n\nconst isPathOfPlugin = specifier => /^\\.{0,2}[\\\\/]/u.test(specifier) || nodePath.isAbsolute(specifier);\n\n// The file that `specifier` is: a path, relative to `directory`, or a package that is looked for from there.\nfunction fileOfPlugin(directory, specifier) {\n  const wanted = isPathOfPlugin(specifier) ? nodePath.resolve(directory, specifier) : specifier;\n  let file;\n  try {\n    file = createRequire(nodePath.join(directory, "noop.js")).resolve(wanted);\n  } catch (error) {\n    // A package that can only be imported.\n    try {\n      file = Bun.resolveSync(wanted, directory);\n    } catch {\n      throw error;\n    }\n  }\n  // `fs` is what it is called.\n  if (!nodePath.isAbsolute(file)) throw new Error(`Cannot find module \'${specifier}\'`);\n  // One file is one plugin, however it is written.\n  return realpathSync(file);\n}\n\nasync function findPlugin([directory, specifier, alias]) {\n  const isLocated = typeof directory === "object";\n  const isPath = isLocated || isPathOfPlugin(specifier);\n  let plugin, file, path;\n  if (isLocated) plugin = await locatedPlugin(directory, alias);\n  else {\n    file = fileOfPlugin(directory, specifier);\n    const module = await load(pathToFileURL(file).href);\n    plugin = module.default ?? module;\n    // Where it is in what `require` returns: that is what is asked where a plugin is located.\n    let required;\n    try {\n      required = require(file);\n    } catch {}\n    path = required === plugin ? [] : ["default"];\n  }\n  if (plugin === null || typeof plugin !== "object") {\n    throw new TypeError(`A plugin must export an object: ${JSON.stringify(alias ?? specifier)}`);\n  }\n  // The other side takes `eslint-plugin-` and the like off a name that is no alias.\n  let name = alias;\n  if (name === null && plugin.meta?.name != null) {\n    if (typeof plugin.meta.name !== "string") throw new TypeError("`plugin.meta.name` must be a string if defined");\n    name = plugin.meta.name;\n  }\n  if (name === null && !isPath) name = specifier;\n  if (name === null) {\n    throw new Error(\n      "Plugin must either define `meta.name`, be loaded from an NPM package with a `name` field in `package.json`, or be given an alias in config",\n    );\n  }\n  // `vue` is a package too, and no plugin.\n  const hasNothing = !["meta", "rules", "configs", "processors", "languages"].some(key => key in plugin);\n  return { name, isAlias: alias !== null, plugin, file, path, hasNothing };\n}\n\n// src/runtime/defer_require.js\nconst lazy = typeof $Bun_lazy === "function" ? $Bun_lazy : undefined;\nconst ifLoaded = lazy?.ifLoaded ?? ((object, key) => object[key]);\n\n// Where the objects are that the modules which are loaded export: `{ module, export }`, as `locate` in `evaluate-eslint.js` has it.\nfunction exportedObjects() {\n  const exported = new Map();\n  for (const [module, { exports }] of Object.entries(require.cache)) {\n    const note = (value, path) => {\n      if (value !== null && typeof value === "object" && !exported.has(value))\n        exported.set(value, { module, export: path });\n    };\n    try {\n      note(exports, []);\n      for (const name of Object.keys(exports ?? {})) note(ifLoaded(exports, name), [name]);\n    } catch {}\n  }\n  return exported;\n}\n\n// Why the last module of a rule could not be loaded.\nlet whyNoRule = "";\n\n// What `lint` returns if there is something in `toImport`.\nconst NEEDS_MODULES = Symbol("modules");\n\n// The modules that `import()` has been given, and those that it is still to be given.\nconst imported = new Set();\nlet toImport = [];\n\n// `require()` of an ES module fails where `import()` does not: if a CommonJS module that it imports requires another ES module that\n// it imports too, as the rules of eslint-plugin-import-x do with `eslint` and `debug`. And what has failed once fails again. After\n// `import()` it only looks the module up.\nasync function importAll(modules) {\n  const started = performance.now();\n  for (const module of modules) imported.add(module);\n  await Promise.allSettled(modules.map(module => load(pathToFileURL(module).href)));\n  loadingTime += performance.now() - started;\n}\n\n// The rule that is there. `undefined`: it cannot be had without its plugin.\nfunction ruleAt(location) {\n  const started = performance.now();\n  whyNoRule = "";\n  try {\n    return exportedAt(require(location.module), location.export);\n  } catch (error) {\n    whyNoRule = ` ${location.module}: ${messageOf(error)}`;\n    return undefined;\n  } finally {\n    loadingTime += performance.now() - started;\n  }\n}\n\n// For `position`: the file is asked for, and nothing is loaded.\nconst ONLY_RESOLVE = -1;\n\n// `position`, `firstRule`: `null` as long as the other side does not know the plugin.\nasync function loadPlugin([location, position, firstRule]) {\n  if (position === ONLY_RESOLVE) return { file: fileOfPlugin(location[0], location[1]) };\n  const key = JSON.stringify(location);\n  let found = pluginsByLocation.get(key);\n  if (found === undefined) {\n    const started = performance.now();\n    pluginsByLocation.set(key, (found = await findPlugin(location)));\n    loadingTime += performance.now() - started;\n  }\n  const { name, isAlias, plugin, file, path, hasNothing } = found;\n  const described = [];\n  // Sorted: a plugin that imports its rules all at once has them in another order each time.\n  const names = Object.keys(plugin.rules ?? {}).sort();\n  if (position === null) for (const it of names) void plugin.rules[it];\n  const exported = position === null ? exportedObjects() : null;\n  names.forEach((ruleName, i) => {\n    // A plugin can load a rule when it is asked for it.\n    if (position !== null) rules[firstRule + i] = { plugin, name: ruleName };\n    else {\n      const rule = plugin.rules[ruleName];\n      if (rule === null || (typeof rule !== "object" && typeof rule !== "function")) {\n        throw new TypeError(`The rule ${JSON.stringify(ruleName)} must be an object: ${rule}`);\n      }\n      const meta = rule.meta;\n      described.push({\n        name: ruleName,\n        at: exported.get(rule),\n        type: meta?.type,\n        fixable: Boolean(meta?.fixable),\n        hasSuggestions: meta?.hasSuggestions === true,\n        schema: asJson(meta?.schema),\n        defaultOptions: asJson(meta?.defaultOptions),\n        deprecated: asJson(meta?.deprecated) || undefined,\n        replacedBy: asJson(meta?.replacedBy),\n      });\n    }\n  });\n  if (position !== null) loadedPlugins.add(position);\n  // ESLint\'s `getObjectId`\n  const { name: called, version } = plugin.meta ?? {};\n  const id =\n    typeof called !== "string" || !called\n      ? null\n      : typeof version === "string" && version\n        ? `${called}@${version}`\n        : called;\n  return { name, isAlias, id, file, export: path, hasNothing, rules: described };\n}\n\n// ------------- ESLint\'s `context` -------------\n\n// The text of the file, without the byte order mark.\nlet text = "";\n// ESLint\'s `SourceCode`: src/jsc/bindings/LintSourceCode.cpp. What a `sourceCode` says is about the file that is being linted.\nconst SourceCode = native.sourceCode(native.TokenStore, [\n  program,\n  scopeManager,\n  () => fileSettings.languageOptions.parserOptions,\n  oxlintScopeManager,\n]);\nlet sourceCode = new SourceCode();\nlet filename = "";\n// The file on the disk, if `filename` is that of a block which a processor has found in it.\nlet physicalFilename = "";\n// `{ settings, languageOptions, freezes }` of the file. `freezes`: rules cannot change these or their options, as in oxlint.\nlet fileSettings = null;\nconst allSettings = new Map();\n// By id: a rule with its options. `own`: what its contexts have of their own.\nconst configured = new Map();\n\nconst isNonArrayObject = value => typeof value === "object" && value !== null && !Array.isArray(value);\n\n// ESLint\'s `deepMerge`.\nfunction deepMerge(first, second) {\n  const result = { ...first, ...second };\n  delete result.__proto__;\n  for (const key of Object.keys(second)) {\n    if (key === "__proto__" || !Object.prototype.propertyIsEnumerable.call(first, key)) continue;\n    if (!isNonArrayObject(first[key])) continue;\n    if (isNonArrayObject(second[key])) result[key] = deepMerge(first[key], second[key]);\n    else if (second[key] === undefined) result[key] = first[key];\n  }\n  return result;\n}\n\n// Settings with something in them that JSON cannot say, like a function: `settings.settings` is merged again, of the objects\n// `sources` of the configuration file.\nasync function loadSettings([id, settings, sources]) {\n  const started = performance.now();\n  let merged = {};\n  for (const { config, index } of sources) merged = deepMerge(merged, (await configObjects(config))[index].settings);\n  loadingTime += performance.now() - started;\n  allSettings.set(id, { ...settings, settings: merged });\n  addParser(settings);\n  return DONE;\n}\n\n// Where the parser of ESLint itself is, of the `eslint` that is installed.\nfunction espreePath() {\n  try {\n    const eslint = createRequire(nodePath.join(cwd, "noop.js")).resolve("eslint/package.json");\n    return createRequire(eslint).resolve("espree");\n  } catch {\n    return undefined;\n  }\n}\n\n// `languageOptions.parser`, with which a rule parses another file than the one that is linted. `parser`: `null`, or what\n// `describeParser` in `evaluate-eslint.js` says about it. It is loaded when one of its functions is called.\nfunction addParser({ languageOptions, parser: known }) {\n  let loaded;\n  if (known === null) {\n    const load = path => (path === undefined ? null : require(path));\n    const get = () => (loaded ??= load(espreePath())) ?? undefined;\n    Object.defineProperty(languageOptions, "parser", { get, enumerable: true, configurable: true });\n    return;\n  }\n  // One that only the configuration file has cannot be called.\n  const names = known.module === undefined ? [] : known.functions;\n  const functions = names.map(name => [name, (...args) => (loaded ??= ruleAt(known))[name](...args)]);\n  languageOptions.parser = { ...known.values, ...Object.fromEntries(functions) };\n}\n\nfunction deepFreeze(value) {\n  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {\n    Object.freeze(value);\n    for (const key of Object.keys(value)) deepFreeze(value[key]);\n  }\n  return value;\n}\n\n// `settings`, which are those of a configuration of oxlint, for a file. `kind`: see `source_type_for_oxlint` in ../host.rs. oxlint decides\n// these for each file.\nconst settingsByKind = new WeakMap();\nfunction settingsFor(settings, kind) {\n  let known = settingsByKind.get(settings);\n  if (known === undefined) settingsByKind.set(settings, (known = []));\n  if (known[kind] === undefined) {\n    const sourceType = ["module", "script", "commonjs"][kind & 3];\n    const ecmaFeatures = {\n      jsx: (kind & 4) === 0,\n      globalReturn: sourceType === "commonjs",\n      impliedStrict: sourceType === "module",\n    };\n    const { languageOptions } = settings;\n    const parserOptions = { ...languageOptions.parserOptions, sourceType, ecmaFeatures };\n    known[kind] = deepFreeze({ ...settings, languageOptions: { ...languageOptions, sourceType, parserOptions } });\n  }\n  return known[kind];\n}\n\n// oxlint\'s `context.languageOptions`: one object for all files. What differs between files is behind getters, which answer for the\n// file being linted.\nconst oxlintLanguageOptions = once(() => {\n  const ecmaFeatures = Object.freeze({\n    get jsx() {\n      return fileSettings.languageOptions.parserOptions.ecmaFeatures.jsx;\n    },\n    get globalReturn() {\n      return fileSettings.languageOptions.parserOptions.ecmaFeatures.globalReturn;\n    },\n    get impliedStrict() {\n      return fileSettings.languageOptions.parserOptions.ecmaFeatures.impliedStrict;\n    },\n  });\n  const parserOptions = Object.freeze({\n    get sourceType() {\n      return fileSettings.languageOptions.sourceType;\n    },\n    ecmaFeatures,\n  });\n  const VisitorKeys = native.visitorKeys(2);\n  let syntax = null;\n  const parser = Object.freeze({\n    name: "oxlint",\n    // The version of oxlint whose plugin API this is.\n    version: "1.87.0",\n    parse(_code, _options) {\n      throw new Error("`context.languageOptions.parser.parse` not implemented yet.");\n    },\n    VisitorKeys,\n    get Syntax() {\n      if (syntax === null) {\n        syntax = Object.create(null);\n        for (const key of Object.keys(VisitorKeys)) syntax[key] = key;\n        Object.freeze(syntax);\n      }\n      return syntax;\n    },\n    latestEcmaVersion: 17,\n    supportedEcmaVersions: Object.freeze([3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]),\n  });\n  return Object.freeze({\n    get sourceType() {\n      return fileSettings.languageOptions.sourceType;\n    },\n    ecmaVersion: 2026,\n    parser,\n    parserOptions,\n    get globals() {\n      return fileSettings.languageOptions.globals;\n    },\n    get env() {\n      return fileSettings.languageOptions.env;\n    },\n  });\n});\n\n// What a context had until ESLint 9, which plugins still ask for.\nconst oldContext = {\n  get parserOptions() {\n    return fileSettings.freezes ? oxlintLanguageOptions().parserOptions : fileSettings.languageOptions.parserOptions;\n  },\n  // Only a configuration for ESLint 8 has it.\n  get parserPath() {\n    return fileSettings.isLegacy ? (fileSettings.parser?.module ?? espreePath() ?? "espree") : undefined;\n  },\n  get parserServices() {\n    return sourceCode.parserServices;\n  },\n  getCwd() {\n    return cwd;\n  },\n  getFilename() {\n    return filename;\n  },\n  getPhysicalFilename() {\n    return physicalFilename;\n  },\n  getSourceCode() {\n    return sourceCode;\n  },\n  getAncestors() {\n    return sourceCode.getAncestors(currentNode);\n  },\n  getDeclaredVariables(node) {\n    return sourceCode.getDeclaredVariables(node);\n  },\n  getScope() {\n    return sourceCode.getScope(currentNode);\n  },\n  markVariableAsUsed(name) {\n    return sourceCode.markVariableAsUsed(name, currentNode);\n  },\n  // ESLint 8\'s `DEPRECATED_SOURCECODE_PASSTHROUGHS`. With all of what ESLint 8 has, `@eslint/compat` adds nothing.\n  getSource: (...args) => sourceCode.getText(...args),\n  getSourceLines: () => sourceCode.getLines(),\n  ...Object.fromEntries(\n    [\n      "getAllComments",\n      "getNodeByRangeIndex",\n      "getComments",\n      "getCommentsBefore",\n      "getCommentsAfter",\n      "getCommentsInside",\n      "getJSDocComment",\n      "getFirstToken",\n      "getFirstTokens",\n      "getLastToken",\n      "getLastTokens",\n      "getTokenAfter",\n      "getTokenBefore",\n      "getTokenByRangeStart",\n      "getTokens",\n      "getTokensAfter",\n      "getTokensBefore",\n      "getTokensBetween",\n    ].map(name => [name, (...args) => sourceCode[name](...args)]),\n  ),\n};\n\n// ESLint\'s `FileContext`: what all rules see of a file. There is one for each file, and the contexts of the rules inherit from it.\nclass FileContext {\n  constructor() {\n    this.cwd = cwd;\n    this.filename = filename;\n    this.physicalFilename = physicalFilename;\n    this.sourceCode = sourceCode;\n    this.languageOptions = fileSettings.languageOptions;\n    this.settings = fileSettings.settings;\n    Object.freeze(this);\n  }\n\n  extend(extension) {\n    return Object.freeze(Object.assign(Object.create(this), extension));\n  }\n}\nfor (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(oldContext))) {\n  Object.defineProperty(FileContext.prototype, key, { ...descriptor, enumerable: false });\n}\n\n// That of oxlint is one for all files, since `createOnce` gets its context once: what it has is always that of the file being linted.\nconst oxlintFileContext = Object.freeze(\n  Object.defineProperties(\n    {\n      get cwd() {\n        return cwd;\n      },\n      get filename() {\n        return filename;\n      },\n      get physicalFilename() {\n        return physicalFilename;\n      },\n      get sourceCode() {\n        return sourceCode;\n      },\n      get settings() {\n        return fileSettings.settings;\n      },\n      get languageOptions() {\n        return oxlintLanguageOptions();\n      },\n      extend: FileContext.prototype.extend,\n    },\n    Object.getOwnPropertyDescriptors(oldContext),\n  ),\n);\n\n// The rule with its options that has `id`, and is at `position` among those that run on the file. Or the position of its plugin,\n// which has to be loaded first. Or `null`: its module is among `toImport`.\nfunction configure(id, position) {\n  const { 0: index, 1: options, 2: ruleId, 3: location, 4: pluginPosition } = askForJson(CONFIGURED, String(position));\n  const ofPlugin = rules[index];\n  if (ofPlugin === undefined && location && !imported.has(location.module)) {\n    toImport.push(location.module);\n    return null;\n  }\n  const found = ofPlugin !== undefined ? ofPlugin.plugin.rules[ofPlugin.name] : location && ruleAt(location);\n  if (found === undefined || found === null) {\n    if (loadedPlugins.has(pluginPosition))\n      throw new Error(`The plugin no longer has the rule \'${ruleId}\'.${whyNoRule}`);\n    return pluginPosition;\n  }\n  // A function is a rule without `meta`, as for ESLint until version 8.\n  const rule = typeof found === "function" ? { create: found } : found;\n  // `once`: what oxlint\'s `createOnce` has returned, which is called the first time the rule runs.\n  // `reporter`: `{ position, meta, report }`, where `report` is `context.report`. See src/jsc/bindings/LintReport.cpp.\n  const entry = { rule, ruleId, own: null, position: 0, once: null, reporter: native.reporter(rule.meta) };\n  entry.own = {\n    id: ruleId,\n    // ESLint leaves them as they are, and rules add to them.\n    options: fileSettings.freezes ? deepFreeze(options) : options,\n    report: entry.reporter.report,\n  };\n  configured.set(id, entry);\n  return entry;\n}\n\n// ------------- listeners -------------\n\n// In the order of the event kinds in `code_path/estree.rs`.\nconst codePathEventNames = [\n  "onCodePathStart",\n  "onCodePathEnd",\n  "onCodePathSegmentStart",\n  "onCodePathSegmentEnd",\n  "onUnreachableCodePathSegmentStart",\n  "onUnreachableCodePathSegmentEnd",\n  "onCodePathSegmentLoop",\n];\n\n// By the key of a listener: `{ kind, number, error }`, what `LISTEN` in `wire.rs` knows it by. A selector also has its `text`.\nconst listenedKeys = new Map();\n// The selectors that the other side has not been asked about yet.\nlet newSelectors = [];\n\nfunction describeKey(key) {\n  let known = listenedKeys.get(key);\n  if (known !== undefined) return known;\n  const isExit = key.endsWith(":exit");\n  const name = isExit ? key.slice(0, -5) : key;\n  const type = native.typeId(name);\n  const event = codePathEventNames.indexOf(key);\n  if (type !== undefined) known = { kind: isExit ? 1 : 0, number: type, error: null };\n  else if (event !== -1) known = { kind: 3, number: event, error: null };\n  else newSelectors.push((known = { kind: 2, number: -1, error: null, text: key }));\n  listenedKeys.set(key, known);\n  return known;\n}\n\nfunction describeNewSelectors() {\n  if (newSelectors.length === 0) return;\n  askForJson(SELECTORS, JSON.stringify(newSelectors.map(it => it.text))).forEach((it, i) => {\n    if (typeof it === "string") newSelectors[i].error = it;\n    else newSelectors[i].number = it;\n  });\n  newSelectors = [];\n}\n\n// The listeners of the file by their key, `{ entry, listener }` each, and the same by the order in which the keys came.\nlet groupByKey = new Map();\nlet groups = [];\n\n// The rule whose code is running, for the message of what it throws.\nlet currentRule = null;\nlet currentNode = null;\n// `currentRule.rule.create()` is being called.\nlet isCreating = false;\n\nfunction addListeners(entry, listeners) {\n  for (const key of Object.keys(listeners)) {\n    const listener = listeners[key];\n    if (typeof listener !== "function") continue;\n    let group = groupByKey.get(key);\n    if (group === undefined) {\n      groupByKey.set(key, (group = []));\n      groups.push(group);\n    }\n    group.push({ entry, listener });\n  }\n}\n\n// What `native.listen` is told.\nlet listenWords = new Uint32Array(64);\n// 0: the tree of typescript-estree, which oxlint\'s is like in every file, 1: that of espree.\nlet fileDialect = 0;\n\nfunction dialect() {\n  return fileDialect;\n}\n\n// Tells the other side that `keys` are listened for. Returns the calls: see `calls.rs`. The nodes come along if there are calls and\n// they are not there yet, or if `wantsTree`.\nfunction listen(keys, wantsTree) {\n  describeNewSelectors();\n  for (const { error } of keys) if (error !== null) throw new SyntaxError(error);\n  const length = 1 + 2 * keys.length;\n  if (listenWords.length < length) listenWords = new Uint32Array(2 * length);\n  // See `LACKS_TREE`, `WANTS_TREE` and `WANTS_ALL_EVENTS` in `wire.rs`.\n  listenWords[0] = (nodes.length === 0 ? 1 : 0) | (wantsTree ? 2 : 0) | (fileSettings.isLegacy === true ? 4 : 0);\n  for (let i = 0; i < keys.length; i++) {\n    listenWords[1 + 2 * i] = keys[i].kind;\n    listenWords[2 + 2 * i] = keys[i].number;\n  }\n  // By index: to take an array apart with `[a, b] =` goes through `Array.prototype`, which a plugin can have changed.\n  const answer = native.listen(listenWords, length);\n  if (answer[1] !== undefined) nodes = answer[1];\n  return answer[0];\n}\n\n// The `Program`\nfunction program() {\n  if (nodes.length === 0) listen([], true);\n  return nodes[0];\n}\n\n// Calls the listeners, in ESLint\'s order.\nfunction traverse() {\n  const calls = listen(Array.from(groupByKey.keys(), describeKey), false);\n  let emitAt = null;\n  for (let at = 0; at < calls.length; at += 2) {\n    const what = calls[at];\n    const group = groups[calls[at + 1]];\n    if (what >= 0x80000000) {\n      emitAt ??= openCodePaths();\n      emitAt(4 * (what - 0x80000000), group ?? []);\n      continue;\n    }\n    const node = (currentNode = nodes[what]);\n    for (let i = 0; i < group.length; i++) {\n      const { entry, listener } = group[i];\n      currentRule = entry;\n      listener(node);\n    }\n  }\n}\n\n// ------------- code paths -------------\n\n// `codePath.origin`, in the order of `Origin` in `code_path/estree.rs`.\nconst codePathOrigins = ["program", "function", "class-field-initializer", "class-static-block"];\n// `native.codePaths` builds the objects. Only ESLint\'s getters and methods live here.\nclass CodePath {\n  get initialSegment() {\n    return this.internal.initialSegment;\n  }\n\n  get finalSegments() {\n    return this.internal.finalSegments;\n  }\n\n  get returnedSegments() {\n    return this.internal.returnedForkContext;\n  }\n\n  get thrownSegments() {\n    return this.internal.thrownForkContext;\n  }\n\n  traverseSegments(optionsOrCallback, callback) {\n    const hasOptions = typeof optionsOrCallback !== "function";\n    const options = (hasOptions && optionsOrCallback) || {};\n    const resolvedCallback = hasOptions ? callback : optionsOrCallback;\n    const startSegment = options.first || this.internal.initialSegment;\n    const lastSegment = options.last;\n    const visited = new Set();\n    const skipped = new Set();\n    const stack = [[startSegment, 0]];\n    let segment = null;\n    let broken = false;\n    const controller = {\n      skip() {\n        skipped.add(segment);\n      },\n      break() {\n        broken = true;\n      },\n    };\n    const isVisited = prevSegment => visited.has(prevSegment) || segment.isLoopedPrevSegment(prevSegment);\n    const isSkipped = prevSegment => skipped.has(prevSegment) || segment.isLoopedPrevSegment(prevSegment);\n    while (stack.length > 0) {\n      const record = stack.at(-1);\n      segment = record[0];\n      const index = record[1];\n      if (index === 0) {\n        const hasPrev = segment.prevSegments.length > 0;\n        if (visited.has(segment) || (segment !== startSegment && hasPrev && !segment.prevSegments.every(isVisited))) {\n          stack.pop();\n          continue;\n        }\n        visited.add(segment);\n        if (skipped.size > 0 && hasPrev && segment.prevSegments.every(isSkipped)) skipped.add(segment);\n        else {\n          resolvedCallback.call(this, segment, controller);\n          if (segment === lastSegment) controller.skip();\n          if (broken) break;\n        }\n      }\n      const end = segment.nextSegments.length - 1;\n      if (index < end) {\n        record[1] += 1;\n        stack.push([segment.nextSegments[index], 0]);\n      } else if (index === end) {\n        record[0] = segment.nextSegments[index];\n        record[1] = 0;\n      } else stack.pop();\n    }\n  }\n}\n\nclass CodePathSegment {\n  isLoopedPrevSegment(segment) {\n    return this.internal.loopedPrevSegments.includes(segment);\n  }\n}\n\nconst legacyPrototype = Object.defineProperties(\n  {},\n  {\n    ...Object.getOwnPropertyDescriptors(CodePath.prototype),\n    currentSegments: {\n      get() {\n        return this.internal.currentSegments;\n      },\n      configurable: true,\n    },\n  },\n);\n// Templates for `native.codePaths`.\nconst codePathKeys = ["id", "origin", "upper", "childCodePaths", "internal"];\nconst codePathShapes = [\n  native.shape(CodePath.prototype, codePathKeys, "", 1),\n  native.shape(Object.prototype, ["initialSegment", "finalSegments", "returnedForkContext", "thrownForkContext"], null),\n  native.shape(\n    CodePathSegment.prototype,\n    ["id", "nextSegments", "prevSegments", "allNextSegments", "allPrevSegments", "reachable", "internal"],\n    "",\n    1,\n  ),\n  native.shape(Object.prototype, ["used", "loopedPrevSegments"], true),\n];\n// The same for a configuration for ESLint 8, where a code path also has `currentSegments`.\nconst legacyCodePathShapes = [native.shape(legacyPrototype, codePathKeys, "", 1), ...codePathShapes.slice(1)];\n\n// Makes the code paths of the file. The analysis is finished before the first listener runs, as in ESLint, so a rule sees the\n// complete graph from the first event on. Returns `emitAt(at, calls)`, which calls the listeners `calls` for the event that starts at\n// `at` in the events, which have four words each: see `code_path/estree.rs`. The events have to come in order.\nfunction openCodePaths() {\n  const isLegacy = fileSettings.isLegacy === true;\n  const shapesOfPaths = isLegacy ? legacyCodePathShapes : codePathShapes;\n  const { 0: paths, 1: segments, 2: events } = native.codePaths(shapesOfPaths, codePathOrigins);\n  if (isLegacy) for (const path of paths) path.internal.currentSegments = [];\n  // `internal` of the code paths that have started and not ended, to keep `currentSegments` up to date.\n  const open = [];\n  // The segments that have ended since `currentSegments` was last replaced.\n  const ended = [];\n  // The start events before this index are in `currentSegments` already.\n  let included = 0;\n  // That of the event that is being emitted.\n  let step = 0;\n  const isStart = kind => kind === 2 || kind === 4;\n  const isEnd = kind => kind === 3 || kind === 5;\n  const kindAt = index => (index < events.length && events[index] === step ? events[index + 1] & 7 : -1);\n  // ESLint 8 replaces `currentSegments` once per step, after the last end event and before the first start event. A new\n  // segment takes the place of the one that ended. `from`: the index of the first start event, if there is one.\n  const replaceCurrentSegments = from => {\n    const current = [...open.at(-1).currentSegments];\n    const places = ended.map(it => current.indexOf(it));\n    let count = 0;\n    for (; isStart(kindAt(from + 4 * count)); count++) {\n      const segment = segments[events[from + 4 * count + 2]];\n      if (count < places.length) current[places[count]] = segment;\n      else current.push(segment);\n    }\n    const removed = places.slice(count);\n    open.at(-1).currentSegments = current.filter((_, place) => !removed.includes(place));\n    ended.length = 0;\n    included = from + 4 * count;\n  };\n  const emitAt = (at, calls) => {\n    step = events[at];\n    const kind = events[at + 1] & 7;\n    const first = (kind < 2 ? paths : segments)[events[at + 2]];\n    if (isLegacy) {\n      if (kind === 0) open.push(first.internal);\n      else if (isStart(kind) && at >= included) replaceCurrentSegments(at);\n    }\n    const node = nodes[events[at + 1] >>> 3];\n    for (const { entry, listener } of calls) {\n      currentRule = entry;\n      if (kind === 6) listener(first, segments[events[at + 3]], node);\n      else listener(first, node);\n    }\n    if (isLegacy) {\n      if (kind === 1) open.pop();\n      else if (isEnd(kind)) {\n        ended.push(first);\n        if (!isEnd(kindAt(at + 4))) replaceCurrentSegments(at + 4);\n      }\n    }\n  };\n  return emitAt;\n}\n\n// ------------- a file -------------\n\nfunction reset() {\n  native.endFile();\n  text = "";\n  sourceCode = new SourceCode();\n  nodes = [];\n  groupByKey = new Map();\n  groups = [];\n  currentRule = currentNode = null;\n  isCreating = false;\n  // Some are left if another rule\'s `create` or `before` threw. They aren\'t for the next file.\n  afterHooks = [];\n  resetScopes();\n}\n\n// Returns the positions of the plugins that are missing, if any are, or `NEEDS_SETTINGS`.\nfunction lint() {\n  const { 0: flags, 1: plugins, 2: settingsId, 3: count, 4: pathLength, 5: physicalLength } = messageWords(6);\n  const words = messageWords(6 + plugins + count);\n  // Only the plugins that have a rule which runs on the file, and which no module exports.\n  const missing = Array.from(words.subarray(6, 6 + plugins)).filter(position => !loadedPlugins.has(position));\n  if (missing.length > 0) return missing;\n  const ids = words.subarray(6 + plugins);\n  fileSettings = allSettings.get(settingsId);\n  if (fileSettings === undefined) {\n    if ((flags & 8) !== 0) return NEEDS_SETTINGS;\n    allSettings.set(settingsId, (fileSettings = askForJson(SETTINGS)));\n    if (fileSettings.freezes) deepFreeze(fileSettings);\n    else addParser(fileSettings);\n  }\n  if (fileSettings.freezes) fileSettings = settingsFor(fileSettings, (flags >> 5) & 7);\n  const entries = Array.from(ids, (id, position) => configured.get(id) ?? configure(id, position));\n  if (toImport.length > 0) return NEEDS_MODULES;\n  const unloaded = new Set(entries.filter(it => typeof it === "number"));\n  if (unloaded.size > 0) return [...unloaded];\n  const pathStart = 24 + 4 * (plugins + count);\n  fileDialect = (flags >> 2) & 1;\n  filename = nativePath(messageText(pathStart, pathStart + pathLength), nodePath);\n  physicalFilename =\n    physicalLength === pathLength ? filename : nativePath(messageText(pathStart, pathStart + physicalLength), nodePath);\n  text = messageText(pathStart + pathLength);\n  native.beginFile(text, flags);\n  const fileContext = fileSettings.freezes ? oxlintFileContext : new FileContext();\n  for (let position = 0; position < count; position++) {\n    const entry = entries[position];\n    entry.position = entry.reporter.position = position;\n    currentRule = entry;\n    // A new context for each file, and a new `sourceCode`, as in ESLint: plugins keep what they know about a file in a `WeakMap`\n    // under one of them.\n    // ESLint only knows `create`. A rule without it, which ESLint refuses, runs as in oxlint.\n    const { create, createOnce } = entry.rule;\n    isCreating = true;\n    const listeners =\n      typeof createOnce === "function" && (fileSettings.freezes || typeof create !== "function")\n        ? listenersOfOnce(entry)\n        : entry.rule.create(fileContext.extend(entry.own));\n    isCreating = false;\n    if (listeners === undefined || listeners === null) {\n      throw new Error(`The create() function for rule \'${entry.ruleId}\' did not return an object.`);\n    }\n    addListeners(entry, listeners);\n  }\n  try {\n    if (groups.length > 0) traverse();\n  } finally {\n    runAfterHooks();\n  }\n  return null;\n}\n\n// The rules whose `after` has to be called when the file is done.\nlet afterHooks = [];\n\n// oxlint\'s alternative to `create`: the listeners are made once, `before` is called with each file and can refuse it, `after`\n// when the file is done.\nfunction listenersOfOnce(entry) {\n  if (entry.once === null) {\n    const { before, after, ...listeners } = entry.rule.createOnce(oxlintFileContext.extend(entry.own));\n    entry.once = { before, after, listeners };\n  }\n  const { before, after, listeners } = entry.once;\n  if (typeof before === "function" && before() === false) return {};\n  if (typeof after === "function") afterHooks.push(entry);\n  return listeners;\n}\n\n// All of them, whatever one of them throws.\nfunction runAfterHooks() {\n  const hooks = afterHooks;\n  afterHooks = [];\n  let thrown = null;\n  for (const entry of hooks) {\n    try {\n      currentRule = entry;\n      entry.once.after();\n    } catch (error) {\n      thrown ??= { error };\n    }\n  }\n  if (thrown !== null) throw thrown.error;\n}\n\nlet hasStarted = false;\n\n// ------------- what is loaded -------------\n\nlet measuresLoading = false;\n// The time that it took to load plugins and processors and that the other side has not been told.\nlet loadingTime = 0;\n// The files that the other side has been told of.\nconst countedModules = new Set();\n\nfunction reportLoading() {\n  const { statSync } = require("node:fs");\n  let bytes = 0;\n  const before = countedModules.size;\n  for (const file of Object.keys(require.cache)) {\n    if (countedModules.has(file) || !nodePath.isAbsolute(file)) continue;\n    countedModules.add(file);\n    bytes += statSync(file, { throwIfNoEntry: false })?.size ?? 0;\n  }\n  const modules = countedModules.size - before;\n  if (modules > 0 || loadingTime > 0) native.askText(LOADED, JSON.stringify([modules, bytes, loadingTime]));\n  loadingTime = 0;\n}\n\n// A plugin says once that an option is deprecated, and remembers that in a variable, which each realm has.\nfunction warnOnce(name) {\n  const print = console[name];\n  // Whether it was held back\n  const printed = new Map();\n  console[name] = {\n    [name](text) {\n      if (arguments.length === 1 && typeof text === "string" && /deprecat|warn/i.test(text)) {\n        const wasHeldBack = printed.get(text);\n        if (wasHeldBack) {\n          // It isn\'t said once after all.\n          printed.set(text, false);\n          Reflect.apply(print, this, arguments);\n        } else if (wasHeldBack === undefined && printed.size < 64) {\n          let holdsBack = false;\n          try {\n            holdsBack = native.askText(PRINTED, name + text) === "1";\n          } catch {}\n          printed.set(text, holdsBack);\n          if (holdsBack) return;\n        }\n      }\n      return Reflect.apply(print, this, arguments);\n    },\n  }[name];\n}\n\nfunction start() {\n  ["log", "warn", "error"].forEach(warnOnce);\n  const { cwd: directory, measures } = askForJson(START);\n  cwd = directory;\n  measuresLoading = measures;\n  defineNodes();\n  hasStarted = true;\n}\n\n// With where in the plugin it was thrown, and without what is not the user\'s.\nfunction describeLoadError(error) {\n  const lines = messageOf(error, it => it?.stack ?? it).split("\\n");\n  const stack = lines.indexOf("Require stack:");\n  if (stack !== -1) lines.length = stack;\n  // What it is made of says more than that there are several.\n  try {\n    if (error instanceof AggregateError) for (const it of error.errors) lines.push(`  ${messageOf(it, String)}`);\n  } catch {}\n  return lines.filter(it => !/^\\s+at .*(?:\\bbun-lint-plugins\\.js|\\(native):\\d+/.test(it)).join("\\n");\n}\n\n// What the engine says, as opposed to a plugin that throws on purpose.\nconst lacksSomething =\n  / is not (?:a |an |defined|iterable)|Cannot (?:access|destructure|find|read|set) |Can\'t find variable/;\n\n// What the other side calls, with what the message is. Returns the result, or a promise of it.\nfunction handle(kind) {\n  if (!hasStarted) start();\n  const again = it => (it[0] === FAILED && lacksSomething.test(it) && lazy?.loadAll() ? respond(kind) : it);\n  let returned = respond(kind);\n  returned = typeof returned === "string" ? again(returned) : returned.then(again);\n  if (!measuresLoading) return returned;\n  if (typeof returned !== "string") return returned.finally(reportLoading);\n  reportLoading();\n  return returned;\n}\n\nfunction respond(kind) {\n  if (kind >= FORMAT_WITH_PRETTIER) return handleForPrettier();\n  if (kind >= LINT_WITH_ESLINT) return handleForEslint(kind);\n  if (kind >= PREPROCESS) return handleForProcessor(kind);\n  if (kind === LOAD_SETTINGS) {\n    return loadSettings(askForJson(MESSAGE)).catch(error => FAILED + describeLoadError(error));\n  }\n  if (kind === LOAD) {\n    return loadPlugin(askForJson(MESSAGE)).then(\n      described => DONE + stringify(described),\n      error => FAILED + describeLoadError(error),\n    );\n  }\n  try {\n    const missing = lint();\n    if (missing === NEEDS_MODULES) return importAll(toImport.splice(0)).then(() => respond(kind));\n    if (missing === NEEDS_SETTINGS) return `${NEEDS_SETTINGS}[]`;\n    if (missing !== null) return NEEDS_PLUGINS + JSON.stringify(missing);\n    const used = usedVariables();\n    native.sendReports();\n    return used.length === 0 ? DONE : DONE + JSON.stringify(used);\n  } catch (error) {\n    // The node is the plugin\'s to change.\n    let line = null;\n    try {\n      line = Number(currentNode.loc.start.line);\n    } catch {}\n    if (fileSettings?.freezes)\n      return FAILED + JSON.stringify([currentRule?.position ?? null, saidByOxlint(error), line]);\n    if (isCreating) return FAILED + JSON.stringify(thrownInCreate(error));\n    return FAILED + JSON.stringify([currentRule?.position ?? null, messageOf(error), line]);\n  } finally {\n    reset();\n  }\n}\n\nreturn handle;\n',
);

const AT_FIRST: usize | null = null;

let LINT_JS_HELD_HERE: PerThread<Pinned<LocalKey<usize | null>> | null> = null;

function HELD(): Pinned<LocalKey<usize | null>> {
  return (LINT_JS_HELD_HERE ??= pinned(new LocalKey<usize | null>(AT_FIRST)));
}

class ThreadVmAsVm extends Vm {
  call(a: u32, b: Bytes, c: (a: u32, b: Bytes, c: Pinned<Buf>) => void): Pinned<Buf> {
    return threadVmCall(a, b, c);
  }
}

const NAME_OF_REALM: Bytes = bytesOf("bun-realm");

const CALL: u32 = 0;

const ASK: u32 = 1;

const ANSWER: u32 = 2;

const RESOLVED: u32 = 3;

const REJECTED: u32 = 4;

const END: u32 = 5;

export function isRealm(): boolean {
  const bytes = argvIter(bunCoreUtilArgv()).next();
  return bytes !== null && isSame(bytes, NAME_OF_REALM);
}

function send(line: Fd, what: u32, kind: u32, content: Bytes): true | null {
  const head = pinned(concat(bytesOf32(what), bytesOf32(kind), bytesOf32(content.length >>> 0)));
  const all: Lasting<Bytes[]> = [head.bytes(), content];
  for (const left of all) {
    let bytes = left;
    while (bytes.length !== 0) {
      let result: usize | null;
      try {
        result = write(line, bytes);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = null;
      }
      if (result === null) return null;
      bytes = bytes.subarray(result);
    }
  }
  return true;
}

function fill(line: Fd, room: Bytes): true | null {
  let filled: usize = 0;
  while (filled < room.length) {
    let result: usize | null;
    try {
      result = read(line, room.subarray(filled));
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = null;
    }
    if (!(result !== null && result > 0)) return null;
    filled += result;
  }
  return true;
}

function receive(line: Fd, content: Pinned<Buf>): [u32, u32] | null {
  const head = zeros(12);
  if (fill(line, head) === null) return null;
  const word = (at: usize): u32 => (head[at] | (head[at + 1] << 8) | (head[at + 2] << 16) | (head[at + 3] << 24)) >>> 0;
  content.length = 0;
  content.resize(word(8), 0);
  if (fill(line, content.bytes()) === null) return null;
  return [word(0), word(4)];
}

function startHere(): void {
  "use alone";
  skipEnvFiles();
  const iterator = argvIter(bunCoreUtilArgv());
  const all = pinned(new Vec<string>());
  let count = 0;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!(count++ >= 1)) continue;
    all.push(textOfUtf8(next));
  }
  startHostWith(all.all());
  const localkey = INHERITED();
  localkey.value.disableDefaultEnvFiles = true;
  runPluginsOfTool();
  virtualMachineGet().transpiler.resolver.opts.packagesRequireLikeNode();
  const bytess: Lasting<Bytes[]> = [eslintPatch()];
  const iterator2 = split(PATHS_A_PATH, letters("\u0000"));
  const vec = pinned(new Vec<Bytes>());
  for (const item of bytess) vec.push(item);
  for (let next = iterator2.iteratorNext(); next !== null; next = iterator2.iteratorNext()) vec.push(next);
  const buf = pinned(new Buf());
  for (const item of vec.all()) buf.add(item);
  const text = textOfUtf8(buf.bytes());
  callInternal("startLint", [text, codeGenerationFromStrings()]);
}

function beRealm(): never {
  let result: Fd;
  try {
    result = dup(3);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = 3;
  }
  const line = result;
  const content = pinned(new Buf());
  if (systemEndWithPeer(4) === 0) systemExit(2);
  FileSystem.init(workingDirectory().bytes());
  startHere();
  for (;;) {
    const lineReceive = receive(line, content);
    if (!(lineReceive !== null && lineReceive[0] === CALL)) break;
    const kind = lineReceive[1];
    let result: Pinned<Buf> | ThrownVecU8;
    try {
      result = threadVmCall(kind, content.bytes(), (kind2, asked, answer) => {
        if ((send(line, ASK, kind2, asked) !== null ? receive(line, answer) : null) === null) systemExit(2);
      });
    } catch (e) {
      if (!(e instanceof ThrownVecU8)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownVecU8)) {
      send(line, RESOLVED, 0, result.bytes());
    } else {
      const text = result.error;
      send(line, REJECTED, 0, text.bytes());
    }
  }
  callInternal("endLint", []);
  exit(0);
}

class Apart implements Value {
  constructor(
    readonly line: Fd,
    readonly pid: i32,
  ) {}

  static start(): Apart | null {
    const pair = (): [Fd, Fd] | null => {
      return orNull(() => socketpair(1, 1, 0, false), ThrownSysErrorError);
    };
    const fd = pair();
    if (fd === null) return null;
    const pair2 = pair();
    if (pair2 === null) return null;
    const [line, other] = fd;
    const watched = pair2[1];
    const iterator = argvIter(bunCoreUtilArgv());
    const argv2 = pinned(new Vec<Bytes>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) argv2.push(next);
    argv2.room[0] = NAME_OF_REALM;
    const bytess = argv2.all();
    const argv = CStringList.fromParts(mappedList<Bytes, [Bytes]>(bytess, item => [item]).all());
    const string_: Bytes | null = orNull(() => selfExePath(), ThrownErrorError);
    if (string_ === null) return null;
    const argv3: Bytes | null = string_;
    const options = pinned(
      new SpawnOptions(
        /* stdin */ { kind: SpawnProcessStdioKind.Inherit },
        /* stdout */ { kind: SpawnProcessStdioKind.Inherit },
        /* stderr */ { kind: SpawnProcessStdioKind.Inherit },
        /* ipc */ null,
        /* extraFds */ [
          { kind: SpawnProcessStdioKind.Pipe, value: other },
          { kind: SpawnProcessStdioKind.Pipe, value: watched },
        ],
        /* cwd */ NOTHING,
        /* detached */ false,
        /* uid */ null,
        /* gid */ null,
        argv3,
        /* stream */ true,
        /* sync */ false,
        /* canBlockEntireThreadToReduceCpuUsageInFastPath */ false,
        /* noSigpipe */ true,
        /* newProcessGroup */ false,
        /* ptySlaveFd */ -1,
        /* linuxPdeathsig */ null,
        /* cgroupFd */ null,
      ),
    );
    const spawned = caught(() => spawnProcessPosix(options, argv.asList(), null), ThrownSpawnSysErrorError);
    let result3Lives = true;
    try {
      const gone: [Pinned<File>, Pinned<File>] = [pinned(File.fromFd(other)), pinned(File.fromFd(watched))];
      gone[0].drop();
      gone[1].drop();
      let made: Pinned<SpawnResult> | null;
      try {
        let spawnResult: Pinned<SpawnResult> | ThrownSysErrorError | null;
        try {
          result3Lives = false;
          if (spawned instanceof ThrownSpawnSysErrorError) throw spawned;
          spawnResult = spawned;
        } catch (e) {
          if (!(e instanceof ThrownSpawnSysErrorError)) throw e;
          spawnResult = null;
        }
        if (spawnResult === null) return null;
        if (spawnResult instanceof ThrownSysErrorError) throw spawnResult;
        made = spawnResult;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        made = null;
      }
      if (made === null) return null;
      try {
        return new Apart(line, made.pid);
      } finally {
        dropSpawnResult(made!);
      }
    } finally {
      if (result3Lives && !(spawned instanceof ThrownSpawnSysErrorError) && !(spawned instanceof ThrownSysErrorError))
        dropSpawnResult(spawned);
    }
  }

  wait(): u32 {
    const result = caught(() => wait4(this.pid, 0, null), ThrownSysErrorError);
    const status = !(result instanceof ThrownSysErrorError) ? result.status : 0x200;
    if ((status & 127) === 0) return (status >>> 8) & 255;
    return 128 + (status & 127);
  }
}

function apartCall(self: Ref<Apart>, kind: u32, content: Bytes, serve: (a: u32, b: Bytes, c: Pinned<Buf>) => void): Buf {
  const received = pinned(new Buf());
  const answer = pinned(new Buf());
  let sent: true | null = send(self.value.line, CALL, kind, content);
  for (;;) {
    const x = sent !== null ? receive(self.value.line, received) : null;
    if (x !== null && x[0] === ASK) {
      const kind = x[1];
      serve(kind, received.bytes(), answer);
    } else {
      if (x !== null && x[0] === RESOLVED) return received.moved();
      if (x !== null) throw new ThrownVecU8(received);
      systemExit(self.value.wait());
    }
    sent = send(self.value.line, ANSWER, 0, answer.bytes());
    answer.length = 0;
  }
}

class Realm implements Value {
  constructor(
    public process: Apart | null,
    public isTaken: boolean,
  ) {}

  static default(): Realm {
    return new Realm(null, false);
  }
}

export class Engines implements Value {
  readonly busyAt: Inline<Lasting<usize[]>, 1>;

  get busy(): usize {
    return this.busyAt[0];
  }

  set busy(x: usize) {
    this.busyAt[0] = x;
  }

  constructor(
    public hasStartedHere: boolean,
    readonly realms: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Realm>>>, Vec<Pinned<Realm>>>>>,
    readonly isFree: Condition,
    readonly demand: Inline<Pinned<GuardedBy<Pinned<Remaining>, Remaining>>>,
    busy: usize,
  ) {
    this.busyAt = [busy];
  }

  static default(): Engines {
    if (isRealm()) beRealm();
    return new Engines(
      /* hasStartedHere */ false,
      GuardedBy.new<Pinned<Vec<Pinned<Realm>>>, Vec<Pinned<Realm>>>(new Vec<Pinned<Realm>>()).moved(),
      /* isFree */ Condition.default(),
      /* demand */ GuardedBy.default_2<Pinned<Remaining>, Remaining>(Remaining.default).moved(),
      /* busy */ 0,
    );
  }

  endAll(this: Pinned<Engines>): void {
    if (this.hasStartedHere) callInternal("endLint", []);
    using made = this.realms.lock();
    for (const it of made.unsynchronizedValue.all()) {
      const it2 = it.process;
      if (it2 === null) continue;
      send(it2.line, END, 0, NOTHING);
      const code = it2.wait();
      if (code !== 0) systemExit(code);
    }
  }

  withProcess(this: Pinned<Engines>, size: usize, then: (a: Vm) => void): void {
    this.holdingAUsizeVoid(null, at => {
      const made = this.realms.lock();
      let apart: Apart | null;
      try {
        apart = made.unsynchronizedValue.room[at].process;
      } finally {
        made.drop();
      }
      const start = apart ?? Apart.start();
      if (start === null) throw new ThrownVecU8(Buf.ofText("Could not start a process for the plugins."));
      const process: Gc<Ref<Apart>> = new Ref<Apart>(start);
      const next = process.value;
      {
        using made = this.realms.lock();
        made.unsynchronizedValue.room[at].process = next;
      }
      then(new ApartAsVm(process));
      demandNote(this.demand, size);
    });
  }

  holding(this: Pinned<Engines>, wanted: usize | null, run: (a: usize) => boolean): boolean {
    const localkey = HELD();
    const at = localkey.value;
    if (at !== null) return run(at);
    const realms = this.realms.lock();
    let realmsLives = true;
    try {
      let at: usize;
      for (;;) {
        const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, realms.unsynchronizedValue.length]);
        const from = ref.value[0];
        const end = ref.value[1];
        let at2: usize | null = null;
        for (let item = from; item < end; item++) {
          if (!realms.unsynchronizedValue.room[item].isTaken && (wanted === null || wanted === item)) {
            at2 = item;
            break;
          }
        }
        if (at2 !== null) {
          at = at2;
          break;
        }
        if (
          wanted === null &&
          realms.unsynchronizedValue.length < Math.max(this.realmsThatFit(), 1) &&
          demandIsWorthAnother(this.demand, realms.unsynchronizedValue.length, 0)
        ) {
          realms.unsynchronizedValue.push(Realm.default());
        } else {
          this.isFree.waitGuarded(realms);
        }
      }
      realms.unsynchronizedValue.room[at].isTaken = true;
      realmsLives = false;
      realms.drop();
      const localkey = HELD();
      localkey.value = at;
      const result = run(at);
      const localkey2 = HELD();
      localkey2.value = null;
      {
        using made = this.realms.lock();
        made.unsynchronizedValue.room[at].isTaken = false;
      }
      this.isFree.notifyAll();
      return result;
    } finally {
      if (realmsLives) realms.drop();
    }
  }

  holdingAUsizeVoid(this: Pinned<Engines>, wanted: usize | null, run: (a: usize) => void): void {
    const localkey = HELD();
    const at = localkey.value;
    if (at !== null) {
      run(at);
      return;
    }
    const realms = this.realms.lock();
    let realmsLives = true;
    try {
      let at: usize;
      for (;;) {
        const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, realms.unsynchronizedValue.length]);
        const from = ref.value[0];
        const end = ref.value[1];
        let at2: usize | null = null;
        for (let item = from; item < end; item++) {
          if (!realms.unsynchronizedValue.room[item].isTaken && (wanted === null || wanted === item)) {
            at2 = item;
            break;
          }
        }
        if (at2 !== null) {
          at = at2;
          break;
        }
        if (
          wanted === null &&
          realms.unsynchronizedValue.length < Math.max(this.realmsThatFit(), 1) &&
          demandIsWorthAnother(this.demand, realms.unsynchronizedValue.length, 0)
        ) {
          realms.unsynchronizedValue.push(Realm.default());
        } else {
          this.isFree.waitGuarded(realms);
        }
      }
      realms.unsynchronizedValue.room[at].isTaken = true;
      realmsLives = false;
      realms.drop();
      const localkey = HELD();
      localkey.value = at;
      let result: true | ThrownVecU8;
      try {
        run(at);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        result = e;
      }
      const localkey2 = HELD();
      localkey2.value = null;
      {
        using made = this.realms.lock();
        made.unsynchronizedValue.room[at].isTaken = false;
      }
      this.isFree.notifyAll();
      if (result instanceof ThrownVecU8) throw result;
      return;
    } finally {
      if (realmsLives) realms.drop();
    }
  }

  withVm(this: Pinned<Engines>, size: usize, then: (a: Vm) => void): void {
    enginesWithVmHere(this, size, then);
  }

  workOff(this: Pinned<Engines>, work: DynWork, meanwhile: () => void): void {
    if (mostThreads() === 1) {
      meanwhile();
      work.finishHere();
      return;
    }
    const realms = this.realms.lock();
    let realmsLives = true;
    try {
      while (
        realms.unsynchronizedValue.length === 0 ||
        (realms.unsynchronizedValue.length < this.realmsThatFit() &&
          work.needsRealms() &&
          demandIsWorthAnother(this.demand, realms.unsynchronizedValue.length, bitOf(work.hasHeavy())))
      ) {
        realms.unsynchronizedValue.push(Realm.default());
      }
      const end = realms.unsynchronizedValue.length;
      const all = pinned(new Vec<usize>());
      all.reserve(end);
      for (let item = 0; item < end; item++) all.push(item);
      realmsLives = false;
      realms.drop();
      const given = all.length;
      this.busyAt[0] = given;
      const each = (given: true, at: usize, given2: usize): void => {
        while (at === 0 && this.holding(0, given => work.heavy())) {}
        while (work.needsRealms() && this.holding(at, given => work.light(at))) {}
        while (work.light(at)) {}
        let was: usize = this.busyAt[0];
        let isDone = false;
        while (!isDone) {
          const old = Relaxed.compareExchange(this.busyAt, 0, was, was - 1);
          isDone = old === was;
          was = old;
        }
      };
      if (dedicatedPool() === null) {
        makeOnce(POOL, 0, () => {
          create();
          return true;
        });
        catchUp();
      }
      threadPoolEachWhile_UnitUsizeFnMutFn(true, each, all.all(), meanwhile);
      return;
    } finally {
      if (realmsLives) realms.drop();
    }
  }

  realmsThatFit(this: Pinned<Engines>): usize {
    "use inline";
    if (mostThreads() === 1) return 1;
    return Math.trunc(memoryForEngines() / NOT_LOADED_YET);
  }

  engineBusy(this: Pinned<Engines>): usize {
    return this.busyAt[0];
  }

  expect(this: Pinned<Engines>, files: usize, size: u64, most: usize): void {
    demandExpect(this.demand, size, Math.min(most, Math.max(files, 1)));
  }

  allowExtraRealm(this: Pinned<Engines>): void {
    demandAllowExtraRealm(this.demand);
  }

  mayNeedRealm(this: Pinned<Engines>, size: u64): void {
    demandMayNeedRealm(this.demand, size);
  }

  needsRealm(this: Pinned<Engines>, size: u64): void {
    demandNeedsRealm(this.demand, size);
  }

  reportRealmNeed(this: Pinned<Engines>, size: u64, neededRealm: boolean): void {
    demandReportRealmNeed(this.demand, size, neededRealm);
  }
}

export function enginesWithVmHere(self: Pinned<Engines>, size: usize, then: (a: Vm) => void): void {
  "use alone";
  "use among threads";
  if (isWithThreads()) {
    self.withProcess(size, then);
    return;
  }
  if (mostThreads() > 1) {
    self.withProcess(size, then);
    return;
  }
  const old = self.hasStartedHere;
  self.hasStartedHere = true;
  if (!old) startHere();
  then(new ThreadVmAsVm());
}

function threadVmCall(kind: u32, content: Bytes, serve: (a: u32, b: Bytes, c: Pinned<Buf>) => void): Buf {
  const vm = virtualMachineGet();
  const ask = functionOf(all => {
    const kind = u32OfFloat(numberOf(all[0]));
    const answer = pinned(new Buf());
    if (kind === 0) return arrayOver(content);
    serve(kind, bytesIn(all[1]) ?? NOTHING, answer);
    return arrayOver(answer.bytes());
  });
  const promise = jsValueAsAnyPromise(jsValueOf(callInternal("lint", [kind | 0, ask])))!;
  failureOf(() => virtualMachineWaitForPromise(vm, promise), ThrownStopped);
  if (anyPromiseStatus(promise) === Status.Pending)
    throw new ThrownVecU8(Buf.ofText("A promise never settled, and nothing is left to wait for."));
  const text = pinned(messageOf(anyPromiseResult(promise)));
  if (anyPromiseStatus(promise) === Status.Rejected) throw new ThrownVecU8(text);
  return text.moved();
}
