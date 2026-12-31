// Vendored from Node.js v26.3.0 deps (acorn-walk.js), minified with esbuild
// to keep the embedded-source literal within compiler limits.
//
// acorn-walk — Copyright (C) 2012-2022 by various contributors (see AUTHORS)
// MIT License. https://github.com/acornjs/acorn
//
// See internal/repl/acorn.ts for the vm.Script rationale. Lazy-loaded.
// prettier-ignore
declare global {
  namespace $Node {
    type AcornWalker<State> = (node, state: State, visit: (node, state: State, override?: string) => void) => void;
    /** Hands the state on, whatever it is. */
    interface AcornBaseWalker {
      <State>(node, state: State, visit: (node, state: State, override?: string) => void): void;
    }
    interface AcornWalk {
      ancestor(node, visitors: Record<string, (node, ancestors: unknown[]) => void>): void;
      simple(node, visitors: Record<string, (node) => void>, base?: object): void;
      base: Record<string, AcornBaseWalker>;
      recursive<State>(node, state: State, functions: Record<string, AcornWalker<State>>): void;
    }
  }
}

let _walk: $Node.AcornWalk | undefined;
function load() {
  if (_walk) return _walk;
  const exportsObj = {};
  const moduleObj = { exports: exportsObj };
  // A variable, because an error quotes the call with its arguments.
  const source =
    '(function(exports, module){(function(c,v){typeof exports=="object"&&typeof module<"u"?v(exports):typeof define=="function"&&define.amd?define(["exports"],v):(c=typeof globalThis<"u"?globalThis:c||self,v((c.acorn=c.acorn||{},c.acorn.walk={})))})(this,function(c){"use strict";function v(t,n,e,r,a){e||(e=i),function f(o,u,p){var s=p||o.type;m(e,s,o,u,f),n[s]&&n[s](o,u)}(t,r,a)}function P(t,n,e,r,a){var f=[];e||(e=i),function o(u,p,s){var l=s||u.type,h=u!==f[f.length-1];h&&f.push(u),m(e,l,u,p,o),n[l]&&n[l](u,p||f,f),h&&f.pop()}(t,r,a)}function w(t,n,e,r,a){var f=e?g(e,r||void 0):r;(function o(u,p,s){f[s||u.type](u,p,o)})(t,n,a)}function y(t){return typeof t=="string"?function(n){return n===t}:t||function(){return!0}}var E=function(n,e){this.node=n,this.state=e};function b(t,n,e,r,a){e||(e=i);var f;(function o(u,p,s){var l=s||u.type;m(e,l,u,p,o),f!==u&&(n(u,p,l),f=u)})(t,r,a)}function D(t,n,e,r){e||(e=i);var a=[],f;(function o(u,p,s){var l=s||u.type,h=u!==a[a.length-1];h&&a.push(u),m(e,l,u,p,o),f!==u&&(n(u,p||a,a,l),f=u),h&&a.pop()})(t,r)}function A(t,n,e,r,a,f){a||(a=i),r=y(r);try{(function o(u,p,s){var l=s||u.type;if((n==null||u.start<=n)&&(e==null||u.end>=e)&&m(a,l,u,p,o),(n==null||u.start===n)&&(e==null||u.end===e)&&r(l,u))throw new E(u,p)})(t,f)}catch(o){if(o instanceof E)return o;throw o}}function N(t,n,e,r,a){e=y(e),r||(r=i);try{(function f(o,u,p){var s=p||o.type;if(!(o.start>n||o.end<n)&&(m(r,s,o,u,f),e(s,o)))throw new E(o,u)})(t,a)}catch(f){if(f instanceof E)return f;throw f}}function C(t,n,e,r,a){e=y(e),r||(r=i);try{(function f(o,u,p){if(!(o.end<n)){var s=p||o.type;if(o.start>=n&&e(s,o))throw new E(o,u);m(r,s,o,u,f)}})(t,a)}catch(f){if(f instanceof E)return f;throw f}}function F(t,n,e,r,a){e=y(e),r||(r=i);var f;return function o(u,p,s){if(!(u.start>n)){var l=s||u.type;u.end<=n&&(!f||f.node.end<u.end)&&e(l,u)&&(f=new E(u,p)),m(r,l,u,p,o)}}(t,a),f}function g(t,n){var e=Object.create(n||i);for(var r in t)e[r]=t[r];return e}function S(t,n,e){e(t,n)}function x(t,n,e){}function m(t,n,e,r,a){if(t[n]==null)throw new Error("No walker function defined for node type "+n);t[n](e,r,a)}var i={};i.Program=i.BlockStatement=i.StaticBlock=function(t,n,e){for(var r=0,a=t.body;r<a.length;r+=1){var f=a[r];e(f,n,"Statement")}},i.Statement=S,i.EmptyStatement=x,i.ExpressionStatement=i.ParenthesizedExpression=i.ChainExpression=function(t,n,e){return e(t.expression,n,"Expression")},i.IfStatement=function(t,n,e){e(t.test,n,"Expression"),e(t.consequent,n,"Statement"),t.alternate&&e(t.alternate,n,"Statement")},i.LabeledStatement=function(t,n,e){return e(t.body,n,"Statement")},i.BreakStatement=i.ContinueStatement=x,i.WithStatement=function(t,n,e){e(t.object,n,"Expression"),e(t.body,n,"Statement")},i.SwitchStatement=function(t,n,e){e(t.discriminant,n,"Expression");for(var r=0,a=t.cases;r<a.length;r+=1){var f=a[r];e(f,n)}},i.SwitchCase=function(t,n,e){t.test&&e(t.test,n,"Expression");for(var r=0,a=t.consequent;r<a.length;r+=1){var f=a[r];e(f,n,"Statement")}},i.ReturnStatement=i.YieldExpression=i.AwaitExpression=function(t,n,e){t.argument&&e(t.argument,n,"Expression")},i.ThrowStatement=i.SpreadElement=function(t,n,e){return e(t.argument,n,"Expression")},i.TryStatement=function(t,n,e){e(t.block,n,"Statement"),t.handler&&e(t.handler,n),t.finalizer&&e(t.finalizer,n,"Statement")},i.CatchClause=function(t,n,e){t.param&&e(t.param,n,"Pattern"),e(t.body,n,"Statement")},i.WhileStatement=i.DoWhileStatement=function(t,n,e){e(t.test,n,"Expression"),e(t.body,n,"Statement")},i.ForStatement=function(t,n,e){t.init&&e(t.init,n,"ForInit"),t.test&&e(t.test,n,"Expression"),t.update&&e(t.update,n,"Expression"),e(t.body,n,"Statement")},i.ForInStatement=i.ForOfStatement=function(t,n,e){e(t.left,n,"ForInit"),e(t.right,n,"Expression"),e(t.body,n,"Statement")},i.ForInit=function(t,n,e){t.type==="VariableDeclaration"?e(t,n):e(t,n,"Expression")},i.DebuggerStatement=x,i.FunctionDeclaration=function(t,n,e){return e(t,n,"Function")},i.VariableDeclaration=function(t,n,e){for(var r=0,a=t.declarations;r<a.length;r+=1){var f=a[r];e(f,n)}},i.VariableDeclarator=function(t,n,e){e(t.id,n,"Pattern"),t.init&&e(t.init,n,"Expression")},i.Function=function(t,n,e){t.id&&e(t.id,n,"Pattern");for(var r=0,a=t.params;r<a.length;r+=1){var f=a[r];e(f,n,"Pattern")}e(t.body,n,t.expression?"Expression":"Statement")},i.Pattern=function(t,n,e){t.type==="Identifier"?e(t,n,"VariablePattern"):t.type==="MemberExpression"?e(t,n,"MemberPattern"):e(t,n)},i.VariablePattern=x,i.MemberPattern=S,i.RestElement=function(t,n,e){return e(t.argument,n,"Pattern")},i.ArrayPattern=function(t,n,e){for(var r=0,a=t.elements;r<a.length;r+=1){var f=a[r];f&&e(f,n,"Pattern")}},i.ObjectPattern=function(t,n,e){for(var r=0,a=t.properties;r<a.length;r+=1){var f=a[r];f.type==="Property"?(f.computed&&e(f.key,n,"Expression"),e(f.value,n,"Pattern")):f.type==="RestElement"&&e(f.argument,n,"Pattern")}},i.Expression=S,i.ThisExpression=i.Super=i.MetaProperty=x,i.ArrayExpression=function(t,n,e){for(var r=0,a=t.elements;r<a.length;r+=1){var f=a[r];f&&e(f,n,"Expression")}},i.ObjectExpression=function(t,n,e){for(var r=0,a=t.properties;r<a.length;r+=1){var f=a[r];e(f,n)}},i.FunctionExpression=i.ArrowFunctionExpression=i.FunctionDeclaration,i.SequenceExpression=function(t,n,e){for(var r=0,a=t.expressions;r<a.length;r+=1){var f=a[r];e(f,n,"Expression")}},i.TemplateLiteral=function(t,n,e){for(var r=0,a=t.quasis;r<a.length;r+=1){var f=a[r];e(f,n)}for(var o=0,u=t.expressions;o<u.length;o+=1){var p=u[o];e(p,n,"Expression")}},i.TemplateElement=x,i.UnaryExpression=i.UpdateExpression=function(t,n,e){e(t.argument,n,"Expression")},i.BinaryExpression=i.LogicalExpression=function(t,n,e){e(t.left,n,"Expression"),e(t.right,n,"Expression")},i.AssignmentExpression=i.AssignmentPattern=function(t,n,e){e(t.left,n,"Pattern"),e(t.right,n,"Expression")},i.ConditionalExpression=function(t,n,e){e(t.test,n,"Expression"),e(t.consequent,n,"Expression"),e(t.alternate,n,"Expression")},i.NewExpression=i.CallExpression=function(t,n,e){if(e(t.callee,n,"Expression"),t.arguments)for(var r=0,a=t.arguments;r<a.length;r+=1){var f=a[r];e(f,n,"Expression")}},i.MemberExpression=function(t,n,e){e(t.object,n,"Expression"),t.computed&&e(t.property,n,"Expression")},i.ExportNamedDeclaration=i.ExportDefaultDeclaration=function(t,n,e){if(t.declaration&&e(t.declaration,n,t.type==="ExportNamedDeclaration"||t.declaration.id?"Statement":"Expression"),t.source&&e(t.source,n,"Expression"),t.attributes)for(var r=0,a=t.attributes;r<a.length;r+=1){var f=a[r];e(f,n)}},i.ExportAllDeclaration=function(t,n,e){if(t.exported&&e(t.exported,n),e(t.source,n,"Expression"),t.attributes)for(var r=0,a=t.attributes;r<a.length;r+=1){var f=a[r];e(f,n)}},i.ImportAttribute=function(t,n,e){e(t.value,n,"Expression")},i.ImportDeclaration=function(t,n,e){for(var r=0,a=t.specifiers;r<a.length;r+=1){var f=a[r];e(f,n)}if(e(t.source,n,"Expression"),t.attributes)for(var o=0,u=t.attributes;o<u.length;o+=1){var p=u[o];e(p,n)}},i.ImportExpression=function(t,n,e){e(t.source,n,"Expression"),t.options&&e(t.options,n,"Expression")},i.ImportSpecifier=i.ImportDefaultSpecifier=i.ImportNamespaceSpecifier=i.Identifier=i.PrivateIdentifier=i.Literal=x,i.TaggedTemplateExpression=function(t,n,e){e(t.tag,n,"Expression"),e(t.quasi,n,"Expression")},i.ClassDeclaration=i.ClassExpression=function(t,n,e){return e(t,n,"Class")},i.Class=function(t,n,e){t.id&&e(t.id,n,"Pattern"),t.superClass&&e(t.superClass,n,"Expression"),e(t.body,n)},i.ClassBody=function(t,n,e){for(var r=0,a=t.body;r<a.length;r+=1){var f=a[r];e(f,n)}},i.MethodDefinition=i.PropertyDefinition=i.Property=function(t,n,e){t.computed&&e(t.key,n,"Expression"),t.value&&e(t.value,n,"Expression")},c.ancestor=P,c.base=i,c.findNodeAfter=C,c.findNodeAround=N,c.findNodeAt=A,c.findNodeBefore=F,c.full=b,c.fullAncestor=D,c.make=g,c.recursive=w,c.simple=v});\n})';
  (
    new (require("node:vm").Script)(source, { filename: "acorn-walk.js" }).runInThisContext() as (
      exports: object,
      module: object,
    ) => void
  )(exportsObj, moduleObj);
  return (_walk = moduleObj.exports as $Node.AcornWalk);
}
export default {
  get ancestor() {
    return load().ancestor;
  },
  get simple() {
    return load().simple;
  },
  get base() {
    return load().base;
  },
  get recursive() {
    return load().recursive;
  },
};
