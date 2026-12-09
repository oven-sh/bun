// From Bun's src/js/internal/repl/completion by tools/port-node.ts
"use strict";
var primordials = require("internal/bun/repl/node-primordials"), __node_module__ = { exports: {} }, {
  ArrayPrototypeFilter,
  ArrayPrototypeForEach,
  ArrayPrototypeIncludes,
  ArrayPrototypeJoin,
  ArrayPrototypeMap,
  ArrayPrototypePop,
  ArrayPrototypePush,
  ArrayPrototypePushApply,
  ArrayPrototypeShift,
  ArrayPrototypeSlice,
  ArrayPrototypeSome,
  ArrayPrototypeSort,
  ArrayPrototypeUnshift,
  ObjectGetOwnPropertyDescriptor,
  ObjectGetPrototypeOf,
  ObjectKeys,
  ReflectApply,
  RegExpPrototypeExec,
  SafeSet,
  StringPrototypeCodePointAt,
  StringPrototypeEndsWith,
  StringPrototypeIncludes,
  StringPrototypeSlice,
  StringPrototypeSplit,
  StringPrototypeStartsWith,
  StringPrototypeToLocaleLowerCase,
  StringPrototypeTrimStart
} = primordials, {
  kContextId,
  getREPLResourceName,
  globalBuiltins,
  getReplBuiltinLibs,
  fixReplRequire
} = require("internal/bun/repl/utils"), { sendInspectorCommand } = require("internal/bun/repl/node-shims"), { isProxy } = require("internal/bun/repl/node-shims"), CJSModule = require("internal/bun/repl/node-shims").Module, { extensionFormatMap } = require("internal/bun/repl/node-shims"), path = require("path"), fs = require("fs"), {
  constants: { ALL_PROPERTIES, SKIP_SYMBOLS },
  getOwnNonIndexProperties
} = require("internal/bun/repl/node-shims"), acorn = require("internal/estree"), acornWalk = require("internal/estree-walk"), importRE = /\bimport\s*\(\s*['"`](([\w@./:-]+\/)?(?:[\w@./:-]*))(?![^'"`])$/, requireRE = /\brequire\s*\(\s*['"`](([\w@./:-]+\/)?(?:[\w@./:-]*))(?![^'"`])$/, fsAutoCompleteRE = /fs(?:\.promises)?\.\s*[a-z][a-zA-Z]+\(\s*["'](.*)/, versionedFileNamesRe = /-\d+\.\d+/;
fixReplRequire(__node_module__);
var { BuiltinModule } = require("internal/bun/repl/node-shims"), nodeSchemeBuiltinLibs = ArrayPrototypeMap(getReplBuiltinLibs(), (lib) => `node:${lib}`);
ArrayPrototypeForEach(BuiltinModule.getSchemeOnlyModuleNames(), (lib) => ArrayPrototypePush(nodeSchemeBuiltinLibs, `node:${lib}`));
function isIdentifier(str) {
  if (str === "")
    return !1;
  let first = StringPrototypeCodePointAt(str, 0);
  if (!acorn.isIdentifierStart(first))
    return !1;
  let firstLen = first > 65535 ? 2 : 1;
  for (let i = firstLen;i < str.length; i += 1) {
    let cp = StringPrototypeCodePointAt(str, i);
    if (!acorn.isIdentifierChar(cp))
      return !1;
    if (cp > 65535)
      i += 1;
  }
  return !0;
}
function isNotLegacyObjectPrototypeMethod(str) {
  return isIdentifier(str) && str !== "__defineGetter__" && str !== "__defineSetter__" && str !== "__lookupGetter__" && str !== "__lookupSetter__";
}
function getGlobalLexicalScopeNames(contextId) {
  return sendInspectorCommand((session) => {
    let names = [];
    return session.post("Runtime.globalLexicalScopeNames", {
      executionContextId: contextId
    }, (error, result) => {
      if (!error)
        names = result.names;
    }), names;
  }, () => []);
}
function filteredOwnPropertyNames(obj) {
  if (!obj)
    return [];
  let isObjectPrototype = !1;
  if (ObjectGetPrototypeOf(obj) === null) {
    let ctorDescriptor = ObjectGetOwnPropertyDescriptor(obj, "constructor");
    if (ctorDescriptor?.value) {
      let ctorProto = ObjectGetPrototypeOf(ctorDescriptor.value);
      isObjectPrototype = ctorProto && ObjectGetPrototypeOf(ctorProto) === obj;
    }
  }
  let filter = ALL_PROPERTIES | SKIP_SYMBOLS;
  return ArrayPrototypeFilter(getOwnNonIndexProperties(obj, filter), isObjectPrototype ? isNotLegacyObjectPrototypeMethod : isIdentifier);
}
function addCommonWords(completionGroups) {
  ArrayPrototypePush(completionGroups, [
    "async",
    "await",
    "break",
    "case",
    "catch",
    "const",
    "continue",
    "debugger",
    "default",
    "delete",
    "do",
    "else",
    "export",
    "false",
    "finally",
    "for",
    "function",
    "if",
    "import",
    "in",
    "instanceof",
    "let",
    "new",
    "null",
    "return",
    "switch",
    "this",
    "throw",
    "true",
    "try",
    "typeof",
    "var",
    "void",
    "while",
    "with",
    "yield"
  ]);
}
function gracefulReaddir(...args) {
  try {
    return ReflectApply(fs.readdirSync, null, args);
  } catch {}
}
function completeFSFunctions(match) {
  let baseName = "", filePath = match[1], fileList = gracefulReaddir(filePath, { withFileTypes: !0 });
  if (!fileList)
    baseName = path.basename(filePath), filePath = path.dirname(filePath), fileList = gracefulReaddir(filePath, { withFileTypes: !0 }) || [];
  return [[ArrayPrototypeMap(ArrayPrototypeFilter(fileList, (dirent) => StringPrototypeStartsWith(dirent.name, baseName)), (d) => d.name)], baseName];
}
function complete(line, callback) {
  let completionGroups = [], completeOn, group;
  line = StringPrototypeTrimStart(line);
  let filter = "", match;
  if ((match = RegExpPrototypeExec(/^\s*\.(\w*)$/, line)) !== null) {
    if (ArrayPrototypePush(completionGroups, ObjectKeys(this.commands)), completeOn = match[1], completeOn.length)
      filter = completeOn;
  } else if ((match = RegExpPrototypeExec(requireRE, line)) !== null) {
    if (completeOn = match[1], filter = completeOn, this.allowBlockingCompletions) {
      let subdir = match[2] || "", extensions = ObjectKeys(CJSModule._extensions), indexes = ArrayPrototypeMap(extensions, (extension) => `index${extension}`);
      ArrayPrototypePush(indexes, "package.json", "index"), group = [];
      let paths = [];
      if (completeOn === ".")
        group = ["./", "../"];
      else if (completeOn === "..")
        group = ["../"];
      else if (RegExpPrototypeExec(/^\.\.?\//, completeOn) !== null)
        paths = [process.cwd()];
      else
        paths = [], ArrayPrototypePushApply(paths, __node_module__.paths), ArrayPrototypePushApply(paths, CJSModule.globalPaths);
      if (ArrayPrototypeForEach(paths, (dir) => {
        dir = path.resolve(dir, subdir);
        let dirents = gracefulReaddir(dir, { withFileTypes: !0 }) || [];
        ArrayPrototypeForEach(dirents, (dirent) => {
          if (RegExpPrototypeExec(versionedFileNamesRe, dirent.name) !== null || dirent.name === ".npm")
            return;
          let extension = path.extname(dirent.name), base = StringPrototypeSlice(dirent.name, 0, -extension.length);
          if (!dirent.isDirectory()) {
            if (StringPrototypeIncludes(extensions, extension) && (!subdir || base !== "index"))
              ArrayPrototypePush(group, `${subdir}${base}`);
            return;
          }
          ArrayPrototypePush(group, `${subdir}${dirent.name}/`);
          let absolute = path.resolve(dir, dirent.name);
          if (ArrayPrototypeSome(gracefulReaddir(absolute) || [], (subfile) => ArrayPrototypeIncludes(indexes, subfile)))
            ArrayPrototypePush(group, `${subdir}${dirent.name}`);
        });
      }), group.length)
        ArrayPrototypePush(completionGroups, group);
    }
    ArrayPrototypePush(completionGroups, getReplBuiltinLibs(), nodeSchemeBuiltinLibs);
  } else if ((match = RegExpPrototypeExec(importRE, line)) !== null) {
    if (completeOn = match[1], filter = completeOn, this.allowBlockingCompletions) {
      let subdir = match[2] || "", extensions = ObjectKeys(extensionFormatMap), indexes = ArrayPrototypeMap(extensions, (ext) => `index${ext}`);
      ArrayPrototypePush(indexes, "package.json"), group = [];
      let paths = [];
      if (completeOn === ".")
        group = ["./", "../"];
      else if (completeOn === "..")
        group = ["../"];
      else if (RegExpPrototypeExec(/^\.\.?\//, completeOn) !== null)
        paths = [process.cwd()];
      else
        paths = ArrayPrototypeSlice(__node_module__.paths);
      if (ArrayPrototypeForEach(paths, (dir) => {
        dir = path.resolve(dir, subdir);
        let isInNodeModules = path.basename(dir) === "node_modules", dirents = gracefulReaddir(dir, { withFileTypes: !0 }) || [];
        ArrayPrototypeForEach(dirents, (dirent) => {
          let { name } = dirent;
          if (RegExpPrototypeExec(versionedFileNamesRe, name) !== null || name === ".npm")
            return;
          if (!dirent.isDirectory()) {
            let extension = path.extname(name);
            if (StringPrototypeIncludes(extensions, extension))
              ArrayPrototypePush(group, `${subdir}${name}`);
            return;
          }
          if (ArrayPrototypePush(group, `${subdir}${name}/`), !subdir && isInNodeModules) {
            let absolute = path.resolve(dir, name), subfiles = gracefulReaddir(absolute) || [];
            if (ArrayPrototypeSome(subfiles, (subfile) => ArrayPrototypeIncludes(indexes, subfile)))
              ArrayPrototypePush(group, `${subdir}${name}`);
          }
        });
      }), group.length)
        ArrayPrototypePush(completionGroups, group);
    }
    ArrayPrototypePush(completionGroups, getReplBuiltinLibs(), nodeSchemeBuiltinLibs);
  } else if ((match = RegExpPrototypeExec(fsAutoCompleteRE, line)) !== null && this.allowBlockingCompletions)
    ({ 0: completionGroups, 1: completeOn } = completeFSFunctions(match));
  else if (line.length === 0 || RegExpPrototypeExec(/\w|\.|\$/, line[line.length - 1]) !== null) {
    let completeTarget = line.length === 0 ? line : findExpressionCompleteTarget(line);
    if (line.length !== 0 && !completeTarget) {
      completionGroupsLoaded();
      return;
    }
    let expr = "";
    if (completeOn = completeTarget, StringPrototypeEndsWith(line, "."))
      expr = StringPrototypeSlice(completeTarget, 0, -1);
    else if (line.length !== 0) {
      let bits = StringPrototypeSplit(completeTarget, ".");
      filter = ArrayPrototypePop(bits), expr = ArrayPrototypeJoin(bits, ".");
    }
    if (!expr) {
      ArrayPrototypePush(completionGroups, getGlobalLexicalScopeNames(this[kContextId]));
      let contextProto = this.context;
      while ((contextProto = ObjectGetPrototypeOf(contextProto)) !== null)
        ArrayPrototypePush(completionGroups, filteredOwnPropertyNames(contextProto));
      let contextOwnNames = filteredOwnPropertyNames(this.context);
      if (!this.useGlobal)
        ArrayPrototypePush(contextOwnNames, ...globalBuiltins);
      if (ArrayPrototypePush(completionGroups, contextOwnNames), filter !== "")
        addCommonWords(completionGroups);
      completionGroupsLoaded();
      return;
    }
    let parsableCompleteTarget = completeTarget.endsWith(".") ? `${completeTarget}x` : completeTarget, completeTargetAst;
    try {
      completeTargetAst = acorn.parse(parsableCompleteTarget, {
        __proto__: null,
        sourceType: "module",
        ecmaVersion: "latest"
      });
    } catch {}
    if (!completeTargetAst)
      return completionGroupsLoaded();
    let { eval: evalFn } = this;
    return includesProxiesOrGetters(completeTargetAst.body[0].expression, parsableCompleteTarget, evalFn, this.context, (includes) => {
      if (includes)
        return completionGroupsLoaded();
      let chaining = ".";
      if (StringPrototypeEndsWith(expr, "?"))
        expr = StringPrototypeSlice(expr, 0, -1), chaining = "?.";
      let memberGroups = [], evalExpr = `try { ${expr} } catch {}`;
      ReflectApply(evalFn, this, [
        evalExpr,
        this.context,
        getREPLResourceName(),
        (e, obj) => {
          try {
            let p;
            if (typeof obj === "object" && obj !== null || typeof obj === "function")
              ArrayPrototypePush(memberGroups, filteredOwnPropertyNames(obj)), p = ObjectGetPrototypeOf(obj);
            else
              p = obj.constructor ? obj.constructor.prototype : null;
            let sentinel = 5;
            while (p !== null && sentinel-- !== 0)
              ArrayPrototypePush(memberGroups, filteredOwnPropertyNames(p)), p = ObjectGetPrototypeOf(p);
          } catch {}
          if (memberGroups.length)
            expr += chaining, ArrayPrototypeForEach(memberGroups, (group) => {
              ArrayPrototypePush(completionGroups, ArrayPrototypeMap(group, (member) => `${expr}${member}`));
            }), filter &&= `${expr}${filter}`;
          completionGroupsLoaded();
        }
      ]);
    });
  }
  return completionGroupsLoaded();
  function completionGroupsLoaded() {
    if (completionGroups.length && filter) {
      let newCompletionGroups = [], lowerCaseFilter = StringPrototypeToLocaleLowerCase(filter);
      ArrayPrototypeForEach(completionGroups, (group) => {
        let filteredGroup = ArrayPrototypeFilter(group, (str) => StringPrototypeStartsWith(StringPrototypeToLocaleLowerCase(str), lowerCaseFilter));
        if (filteredGroup.length)
          ArrayPrototypePush(newCompletionGroups, filteredGroup);
      }), completionGroups = newCompletionGroups;
    }
    let completions = [], uniqueSet = new SafeSet;
    if (uniqueSet.add(""), ArrayPrototypeForEach(completionGroups, (group) => {
      ArrayPrototypeSort(group, (a, b) => b > a ? 1 : -1);
      let setSize = uniqueSet.size;
      if (ArrayPrototypeForEach(group, (entry) => {
        if (!uniqueSet.has(entry))
          ArrayPrototypeUnshift(completions, entry), uniqueSet.add(entry);
      }), uniqueSet.size !== setSize)
        ArrayPrototypeUnshift(completions, "");
    }), completions[0] === "")
      ArrayPrototypeShift(completions);
    callback(null, [completions, completeOn]);
  }
}
function findExpressionCompleteTarget(code) {
  if (!code)
    return null;
  if (code.at(-1) === ".") {
    if (code.at(-2) === "?") {
      let result = findExpressionCompleteTarget(code.slice(0, -2));
      return !result ? result : `${result}?.`;
    }
    let result = findExpressionCompleteTarget(code.slice(0, -1));
    return !result ? result : `${result}.`;
  }
  let ast;
  try {
    ast = acorn.parse(code, { __proto__: null, sourceType: "module", ecmaVersion: "latest" });
  } catch {
    let keywords = code.split(" ");
    if (keywords.length > 1)
      return findExpressionCompleteTarget(keywords.at(-1));
    return null;
  }
  let lastBodyStatement = ast.body[ast.body.length - 1];
  if (!lastBodyStatement)
    return null;
  if (lastBodyStatement.type === "BlockStatement")
    return null;
  if (lastBodyStatement.type === "ExpressionStatement" && lastBodyStatement.expression.right) {
    let exprRight = lastBodyStatement.expression.right, exprRightCode = code.slice(exprRight.start, exprRight.end);
    return findExpressionCompleteTarget(exprRightCode);
  }
  if (lastBodyStatement.type === "VariableDeclaration") {
    let lastDeclarationInit = lastBodyStatement.declarations.at(-1).init;
    if (!lastDeclarationInit)
      return null;
    let lastDeclarationInitCode = code.slice(lastDeclarationInit.start, lastDeclarationInit.end);
    return findExpressionCompleteTarget(lastDeclarationInitCode);
  }
  if (lastBodyStatement.type === "ExpressionStatement" && lastBodyStatement.expression.type === "UnaryExpression" && lastBodyStatement.expression.argument) {
    let argument = lastBodyStatement.expression.argument, argumentCode = code.slice(argument.start, argument.end);
    return findExpressionCompleteTarget(argumentCode);
  }
  if (lastBodyStatement.type === "ExpressionStatement" && lastBodyStatement.expression.type === "NewExpression" && lastBodyStatement.expression.callee) {
    let callee = lastBodyStatement.expression.callee, calleeCode = code.slice(callee.start, callee.end);
    return findExpressionCompleteTarget(calleeCode);
  }
  let isAllowed = !0, disallow = () => isAllowed = !1;
  if (acornWalk.simple(lastBodyStatement, {
    ForInStatement: disallow,
    ForOfStatement: disallow,
    CallExpression: disallow,
    AssignmentExpression: disallow,
    UpdateExpression: disallow
  }), !isAllowed)
    return null;
  return code.slice(lastBodyStatement.start, lastBodyStatement.end);
}
function includesProxiesOrGetters(expr, exprStr, evalFn, ctx, callback) {
  if (expr?.type !== "MemberExpression")
    return callback(!1);
  if (expr.object.type === "MemberExpression")
    return includesProxiesOrGetters(expr.object, exprStr.slice(0, expr.object.end), evalFn, ctx, (includes, lastEvaledObj) => {
      if (includes)
        return callback(includes);
      if (isProxy(lastEvaledObj))
        return callback(!0);
      return hasGetterOrIsProxy(lastEvaledObj, expr.property, (doesHaveGetterOrIsProxy) => callback(doesHaveGetterOrIsProxy));
    });
  if (expr.object.type === "Identifier")
    return evalFn(`try { ${expr.object.name} } catch {}`, ctx, getREPLResourceName(), (err, obj) => {
      if (err)
        return callback(!1);
      if (isProxy(obj))
        return callback(!0);
      return hasGetterOrIsProxy(obj, expr.property, (doesHaveGetterOrIsProxy) => {
        if (doesHaveGetterOrIsProxy)
          return callback(!0);
        return evalFn(`try { ${exprStr} } catch {} `, ctx, getREPLResourceName(), (err, obj) => {
          if (err)
            return callback(!1);
          return callback(!1, obj);
        });
      });
    });
  function hasGetterOrIsProxy(obj, astProp, cb) {
    if (!obj || !astProp)
      return cb(!1);
    if (astProp.type === "Literal")
      return propHasGetterOrIsProxy(obj, astProp.value, cb);
    if (astProp.type === "Identifier" && exprStr.at(astProp.start - 1) === ".")
      return propHasGetterOrIsProxy(obj, astProp.name, cb);
    return evalFn(`try { ${exprStr.slice(astProp.start, astProp.end)} } catch {} `, ctx, getREPLResourceName(), (err, evaledProp) => {
      if (err)
        return cb(!1);
      if (typeof evaledProp === "string")
        return propHasGetterOrIsProxy(obj, evaledProp, cb);
      return cb(!1);
    });
  }
  return callback(!1);
}
function propHasGetterOrIsProxy(obj, prop, cb) {
  if (typeof ObjectGetOwnPropertyDescriptor(obj, prop)?.get === "function")
    return cb(!0);
  if (isProxy(obj[prop]))
    return cb(!0);
  return cb(!1);
}
__node_module__.exports = {
  complete
};
var in_default = __node_module__.exports;
module.exports = in_default;

// From src/js/internal/repl/completion.ts:
// Ported from Node.js v26.3.0 lib/internal/repl/completion.js for Bun's node:repl.
// Attribution: derived from Node.js, MIT licensed (Node.js contributors).
// prettier-ignore
