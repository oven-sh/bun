// With `--sealed`, such a change throws. The names are those of src/parts/sealed.ts.

const SEALED =
  /^(Object|Array|String|Number|Boolean|Symbol|Math|JSON|Reflect|(Weak)?(Map|Set)|RegExp|Date|Promise|BigInt|(Int|Uint)(8|16|32)Array|Float(32|64)Array|parse(Int|Float)|is(NaN|Finite)|(en|de)codeURI(Component)?)(\.prototype)?$|^(Function|Iterator)\.prototype$/;
const HOOKS = /^(then|next|return|throw|exec|join|has|keys|get|set|add|toISOString|\d.*|NaN|Infinity)$/;
const bare = n => (/^(TS\w+|Chain|Parenthesized)Expression$|^TSTypeAssertion$/.test(n?.type) ? bare(n.expression) : n);
const keyOf = (n, computed) => (computed || n?.type === "Literal" ? n?.value : n?.name);

export default {
  meta: {
    type: "problem",
    docs: { description: "Disallow replacing or deleting standard built-ins, and extending their prototypes" },
    messages: { changed: "A sealed program cannot change {{path}}." },
    schema: [],
  },
  create(context) {
    function isGlobal(id) {
      for (let scope = context.sourceCode.getScope(id); scope; scope = scope.upper)
        if (scope.set.get(id.name)?.defs.length) return false;
      return true;
    }
    /** The keys that lead to it from the global object. */
    function pathOf(node, n = bare(node)) {
      if (n?.type === "Identifier") return isGlobal(n) && (/^(globalThis|global|self)$/.test(n.name) ? [] : [n.name]);
      const holder = n?.type === "MemberExpression" && pathOf(n.object);
      return holder && [...holder, keyOf(n.property, n.computed)];
    }
    function check(node, path) {
      if (!path) return;
      const [holder, key] = [path.slice(0, -1), path.at(-1)];
      if (!SEALED.test(holder.join(".") || String(key))) return;
      const isThere = key === undefined || key in holder.reduce((o, step) => o[step] ?? {}, globalThis);
      if (node.type === "AssignmentExpression" && path.join(".") === "Date.now") return;
      const isNewMethod =
        node.type === "AssignmentExpression" &&
        !/^(Object|Iterator)$/.test(holder[0]) &&
        !HOOKS.test(key) &&
        !(key in Reflect);
      if (isThere || (holder[1] === "prototype" && !isNewMethod))
        context.report({ node, messageId: "changed", data: { path: path.map(step => step ?? "*").join(".") } });
    }
    return {
      // A polyfill for what is there never stores.
      AssignmentExpression: n => void (/^(\?\?|\|\|)=$/.test(n.operator) || check(n, pathOf(n.left))),
      UnaryExpression: n => void (n.operator === "delete" && check(n, pathOf(n.argument))),
      CallExpression(n) {
        if (!/^(Object|Reflect)$/.test(n.callee.object?.name)) return;
        const [{ name }, holder, second] = [n.callee.property, pathOf(n.arguments[0]), bare(n.arguments[1])];
        if (holder && /^(defineProperty|set|deleteProperty)$/.test(name)) check(n, [...holder, keyOf(second, true)]);
        if (holder && /^(assign|defineProperties)$/.test(name))
          for (const p of second?.properties ?? [{}]) check(n, [...holder, keyOf(p.key, p.computed)]);
      },
    };
  },
};
