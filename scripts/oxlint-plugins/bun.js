// Custom oxlint rules for Bun's built-in JavaScript (src/js/**).
//
// Registered via `jsPlugins` in oxlint.json. Rules are written against
// oxlint's ESTree-compatible AST (see the `oxlint/plugins-dev` type
// definitions). Run with `bun lint`.

/** What TypeScript writes around an expression and erases: `a!.b` is `a.b`, and `(a.b as F)()` is `a.b()`. */
function isErasedWrapper(node) {
  switch (node?.type) {
    case "TSNonNullExpression":
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "ParenthesizedExpression":
      return true;
    default:
      return false;
  }
}

/** `node`, or the outermost erased wrapper around it. */
function withErasedWrappers(node) {
  while (isErasedWrapper(node.parent)) node = node.parent;
  return node;
}

/**
 * Return a textual key for a simple static member expression chain made of
 * identifiers and `this`, e.g. `options.foo` or `this.a.b`. Returns `null`
 * for anything else (computed access, calls, optional chaining, literals).
 */
function memberExpressionKey(node) {
  if (!node || node.type !== "MemberExpression" || node.computed || node.optional) {
    return null;
  }
  const { property } = node;
  let { object } = node;
  while (object.type === "TSNonNullExpression") object = object.expression;
  if (!property || property.type !== "Identifier") {
    return null;
  }
  let base;
  if (object.type === "Identifier") {
    base = object.name;
  } else if (object.type === "ThisExpression") {
    base = "this";
  } else if (object.type === "MemberExpression") {
    base = memberExpressionKey(object);
    if (base === null) return null;
  } else {
    return null;
  }
  return base + "." + property.name;
}

/**
 * True if `node` is the target of an assignment (simple or compound), an
 * update expression, or a `delete`. None of these can be replaced by a read
 * of a cached local.
 */
function isWriteTarget(node) {
  node = withErasedWrappers(node);
  const parent = node.parent;
  if (!parent) return false;
  if (parent.type === "AssignmentExpression" && parent.left === node) return true;
  if (parent.type === "UpdateExpression" && parent.argument === node) return true;
  if (parent.type === "UnaryExpression" && parent.operator === "delete" && parent.argument === node) return true;
  return false;
}

/**
 * True if `node` is the callee of a call/new/tagged-template. Caching a
 * method in a local loses the receiver, so `obj.fn()` in the body is not
 * something a simple `const fn = obj.fn` can replace.
 */
function isCallee(node) {
  node = withErasedWrappers(node);
  const parent = node.parent;
  if (!parent) return false;
  if ((parent.type === "CallExpression" || parent.type === "NewExpression") && parent.callee === node) return true;
  if (parent.type === "TaggedTemplateExpression" && parent.tag === node) return true;
  return false;
}

function skipKey(k) {
  return k === "parent" || k === "type" || k === "loc" || k === "range" || k === "start" || k === "end";
}

/**
 * Collect every simple static member-expression read inside the `if` test.
 * Only the outermost chain is recorded (`a.b.c`, not also `a.b`). Callees and
 * write targets are ignored: `if (obj.fn())` reads `obj.fn` but the value
 * itself isn't something a local can reuse.
 *
 * A member expression that appears as the right-hand side of an assignment
 * (`(local = obj.prop)`) is recorded in `cached` instead of `out`: that is
 * the inline cache pattern this rule recommends, so a fallback
 * `local ?? obj.prop` read in the body should not be flagged.
 */
function collectTestMembers(node, out, cached) {
  if (!node || typeof node !== "object") return;
  switch (node.type) {
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ArrowFunctionExpression":
    case "ClassDeclaration":
    case "ClassExpression":
      return;
    case "MemberExpression":
      if (!isCallee(node) && !isWriteTarget(node)) {
        const key = memberExpressionKey(node);
        if (key !== null) {
          const parent = node.parent;
          if (parent && parent.type === "AssignmentExpression" && parent.operator === "=" && parent.right === node) {
            cached.add(key);
          } else if (!out.has(key)) {
            out.set(key, node);
          }
          return;
        }
      }
      break;
  }
  for (const k in node) {
    if (skipKey(k)) continue;
    const v = node[k];
    if (Array.isArray(v)) {
      for (const child of v) {
        if (child && typeof child === "object") collectTestMembers(child, out, cached);
      }
    } else if (v && typeof v === "object" && typeof v.type === "string") {
      collectTestMembers(v, out, cached);
    }
  }
}

const READ = 1;
const WRITE = 2;
const CALLED = 4;

/**
 * Walk `node` collecting read/write/called flags for the static member
 * expression identified by `key`. Does not descend into nested functions or
 * classes: those run later with a different scope, so caching at the `if`
 * wouldn't help (and the value may legitimately differ by then).
 */
function memberAccessFlags(node, key) {
  if (!node || typeof node !== "object") return 0;
  let flags = 0;
  switch (node.type) {
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ArrowFunctionExpression":
    case "ClassDeclaration":
    case "ClassExpression":
      return 0;
    case "MemberExpression":
      if (memberExpressionKey(node) === key) {
        if (isWriteTarget(node)) {
          // Compound assignments (`+=`, `&&=`) and `++`/`--` also read the
          // previous value, but the suggested refactor still can't
          // eliminate the write-back, so treat them purely as writes here.
          flags |= WRITE;
        } else if (isCallee(node)) {
          flags |= CALLED;
        } else {
          flags |= READ;
        }
      }
      break;
  }
  for (const k in node) {
    if (skipKey(k)) continue;
    const v = node[k];
    if (Array.isArray(v)) {
      for (const child of v) {
        if (child && typeof child === "object") flags |= memberAccessFlags(child, key);
      }
    } else if (v && typeof v === "object" && typeof v.type === "string") {
      flags |= memberAccessFlags(v, key);
    }
  }
  return flags;
}

const noDuplicateConditionalPropertyAccess = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Disallow reading the same property in an `if` condition and again in its body. " +
        "Destructure or cache the property in a local first so the getter runs once.",
    },
    messages: {
      duplicate:
        "`{{expr}}` is read in the `if` condition and again in the body. " +
        "Read it into a local first (e.g. `const { {{prop}} } = {{base}}`) so the property is only accessed once.",
    },
    schema: [],
  },
  create(context) {
    // A member of a `const enum` is a constant: nothing is read at run time.
    const constEnums = new Set();
    return {
      Program(node) {
        for (const statement of node.body) {
          const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
          if (declaration?.type === "TSEnumDeclaration" && declaration.const) constEnums.add(declaration.id.name);
        }
      },
      IfStatement(node) {
        const members = new Map();
        const cached = new Set();
        collectTestMembers(node.test, members, cached);
        // A property already cached via `(local = obj.prop)` in the
        // condition is the pattern this rule recommends; don't flag it.
        for (const key of cached) members.delete(key);
        for (const key of members.keys()) {
          if (constEnums.has(key.slice(0, key.indexOf(".")))) members.delete(key);
        }
        if (members.size === 0) return;

        for (const [key, member] of members) {
          const flags = memberAccessFlags(node.consequent, key);
          // If the body writes to the same property, caching it in a local
          // would change semantics (later reads would see the stale value).
          if (flags & WRITE) continue;
          // If the body calls it as a method, caching it in a local loses
          // the receiver; the simple refactor doesn't apply.
          if (flags & CALLED) continue;
          if (!(flags & READ)) continue;

          const dot = key.lastIndexOf(".");
          context.report({
            node: member,
            messageId: "duplicate",
            data: {
              expr: key,
              prop: key.slice(dot + 1),
              base: key.slice(0, dot),
            },
          });
        }
      },
    };
  },
};

/** Whether evaluating `expression` and dropping its value does nothing that a reader would expect of a statement. */
function isOnlyAValue(expression) {
  switch (expression.type) {
    case "ArrayExpression":
    case "ArrowFunctionExpression":
    case "BinaryExpression":
    case "ClassExpression":
    case "ConditionalExpression":
    case "FunctionExpression":
    case "Identifier":
    case "Literal":
    case "LogicalExpression":
    case "MemberExpression":
    case "MetaProperty":
    case "ObjectExpression":
    case "SequenceExpression":
    case "TaggedTemplateExpression":
    case "TemplateLiteral":
    case "ThisExpression":
      return true;
    case "UnaryExpression":
      return expression.operator !== "void" && expression.operator !== "delete";
    case "ChainExpression":
    case "TSInstantiationExpression":
    case "TSTypeAssertion":
      return isOnlyAValue(expression.expression);
    default:
      return isErasedWrapper(expression) && isOnlyAValue(expression.expression);
  }
}

/** `"unlikely";` where `bun build --compile --aot` reads it: the first statement of a block that is an arm of an `if`. */
function isUnlikelyMark(statement) {
  let { expression } = statement;
  if (expression.type === "ParenthesizedExpression") expression = expression.expression;
  const block = statement.parent;
  return (
    expression.type === "Literal" &&
    expression.value === "unlikely" &&
    block.type === "BlockStatement" &&
    block.body[0] === statement &&
    block.parent.type === "IfStatement"
  );
}

/** `("frames are native code");` or `("has no frames");` where `bun build --compile --aot` reads it: the first statement of a function. */
function isFramesMark(statement) {
  let { expression } = statement;
  if (expression.type === "ParenthesizedExpression") expression = expression.expression;
  const block = statement.parent;
  return (
    expression.type === "Literal" &&
    (expression.value === "frames are native code" || expression.value === "has no frames") &&
    block.type === "BlockStatement" &&
    block.body[0] === statement &&
    (block.parent.type === "FunctionDeclaration" || block.parent.type === "FunctionExpression")
  );
}

const noUnusedExpressions = {
  meta: {
    type: "problem",
    docs: {
      description:
        "ESLint's `no-unused-expressions` with its default options, " +
        'except that `"unlikely";` may be the first statement of an arm of an `if`, ' +
        'and `("frames are native code");` or `("has no frames");` the first statement of a function.',
    },
    messages: {
      unused: "Expected expression to be used",
    },
    schema: [],
  },
  create(context) {
    return {
      ExpressionStatement(node) {
        if (typeof node.directive === "string" || !isOnlyAValue(node.expression)) return;
        if (isUnlikelyMark(node) || isFramesMark(node)) return;
        context.report({ node, messageId: "unused" });
      },
    };
  },
};

function isMessage(node, localsWithMessage) {
  while (isErasedWrapper(node) || node?.type === "ChainExpression") node = node.expression;
  if (localsWithMessage.has(node)) return true;
  return node?.type === "MemberExpression" && !node.computed && node.property.name === "message";
}

/** The text that a call looks into: `a` in `a.includes(b)`, `re.test(a)` and `StringPrototypeIncludes.$call(a, b)`. */
function searchedText({ callee, arguments: [first, second] }) {
  if (callee.property?.name === "$call") callee = callee.object;
  const { name } = callee.property ?? callee;
  if (/^(includes|startsWith|endsWith|indexOf|match|search|replace|replaceAll)$/.test(name)) return callee.object;
  if (/^(test|exec|StringPrototype(Includes|StartsWith|EndsWith|IndexOf|Match|Search|Replace(All)?))$/.test(name))
    return first;
  if (/^RegExpPrototype(Test|Exec)$/.test(name)) return second;
}

const noMessageMatch = {
  meta: {
    type: "problem",
    docs: { description: "Disallow telling errors apart by their message." },
    messages: { matched: "Tell errors apart by their `code` or class, not by their message." },
    schema: [],
  },
  create(context) {
    const locals = new Set();
    const check = node => isMessage(node, locals) && context.report({ node, messageId: "matched" });
    return {
      VariableDeclarator(node) {
        const local = isMessage(node.init, locals)
          ? node.id
          : node.id.properties?.find(it => it.key?.name === "message")?.value;
        for (const { name, references } of context.sourceCode.getDeclaredVariables(node))
          if (name === local?.name) for (const { identifier } of references) locals.add(identifier);
      },
      BinaryExpression({ operator, left, right }) {
        if (/^[!=]==?$/.test(operator) && typeof right.value === "string" && right.value !== "") check(left);
      },
      SwitchStatement: node => check(node.discriminant),
      CallExpression: node => check(searchedText(node)),
    };
  },
};

export default {
  meta: {
    name: "bun",
  },
  rules: {
    "no-duplicate-conditional-property-access": noDuplicateConditionalPropertyAccess,
    "no-unused-expressions": noUnusedExpressions,
    "no-message-match": noMessageMatch,
  },
};
