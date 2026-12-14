mod support;
use support::*;

use Binding::Symbol;

const FILE_SCOPE: ScopeId = ScopeId(0);

const CLASS_EXPRESSION_DECORATORS: &[&str] = &[
    r#"const D = @(eval("d")) class C {};"#,
    r#"const D = @(eval("d")) class {};"#,
];

fn function_scope(s: &Analyzed<'_>, kind: FnKind) -> ScopeId {
    let index = s.hir.fns.iter().position(|func| func.kind == kind).unwrap();
    s.bound.fns[index].scope
}

fn only_eval_scope(s: &Analyzed<'_>) -> EvalScope {
    let [(_, scope)] = s.bound.runtime.eval_scopes()[..] else {
        panic!("{:?}", s.bound.runtime.eval_scopes());
    };
    scope
}

#[test]
fn class_is_strict_in_sloppy_file() {
    analyzed(
        "a.cjs",
        "function f() { { let a; } } class C { m() {} }",
        |s| {
            assert!(!s.bound.is_strict_scope(FILE_SCOPE));
            assert!(!s.bound.is_strict_scope(function_scope(s, FnKind::Decl)));
            assert!(
                !s.bound
                    .is_strict_scope(s.bound.symbol_scope(s.variable("a", 0)))
            );
            assert!(
                s.bound
                    .is_strict_scope(s.bound.class_scope[s.class("C").idx()])
            );
            assert!(s.bound.is_strict_scope(function_scope(s, FnKind::Method)));
        },
    );
}

#[test]
fn file_directive_makes_every_scope_strict() {
    analyzed(
        "a.cjs",
        r#""use strict"; function f() { { let a; } }"#,
        |s| {
            for scope in (0..s.bound.scopes.len() as u32).map(ScopeId) {
                assert!(s.bound.is_strict_scope(scope), "{scope:?}");
            }
        },
    );
}

#[test]
fn function_directive_makes_scopes_of_function_strict() {
    analyzed(
        "a.cjs",
        r#"function f() { "use strict"; { let a; } }"#,
        |s| {
            assert!(!s.bound.is_strict_scope(ScopeId(0)));
            for scope in (1..s.bound.scopes.len() as u32).map(ScopeId) {
                assert!(s.bound.is_strict_scope(scope), "{scope:?}");
            }
        },
    );
}

#[test]
fn module_without_module_syntax_is_strict() {
    analyzed("a.mjs", "function f() { { let a; } }", |s| {
        assert_ne!(s.hir.strictness, Strictness::BySyntax);
        for scope in (0..s.bound.scopes.len() as u32).map(ScopeId) {
            assert!(s.bound.is_strict_scope(scope), "{scope:?}");
        }
    });
}

#[test]
fn class_expression_decorators_run_outside_class() {
    for &text in CLASS_EXPRESSION_DECORATORS {
        analyzed("a.cts", text, |s| {
            let eval = only_eval_scope(s);
            let kind = s.bound.scopes[eval.scope.idx()].kind;
            assert_eq!(kind, ScopeKind::ClassDecorators(ClassId(0)), "{text}");
            assert_eq!(
                s.bound.scopes[eval.scope.idx()].parent,
                s.bound.class_scope[0],
                "{text}"
            );
            assert_eq!(
                s.bound.runtime_parent_scope(&s.hir, eval.scope),
                FILE_SCOPE,
                "{text}"
            );
            assert_eq!(s.bound.code_unit(eval.scope), CodeUnit::File, "{text}");
            assert!(eval.is_sloppy, "{text}");
            assert!(!s.bound.is_strict_scope(eval.scope), "{text}");
        });
    }
}

#[test]
fn class_declaration_decorators_run_outside_class() {
    analyzed("a.cts", r#"@(eval("d")) class C {}"#, |s| {
        let eval = only_eval_scope(s);
        assert_eq!(eval.scope, FILE_SCOPE);
        assert!(eval.is_sloppy);
    });
}

#[test]
fn member_decorators_run_inside_class() {
    analyzed(
        "a.cts",
        r#"const D = class C { @(eval("d")) m() {} };"#,
        |s| {
            let eval = only_eval_scope(s);
            assert!(!eval.is_sloppy);
            assert!(s.bound.is_strict_scope(eval.scope));
        },
    );
}

fn analyzed_with_legacy_decorators(text: &str, test: impl for<'s> FnOnce(&Analyzed<'s>) + Send) {
    let source = Source {
        experimental_decorators: true,
        ..Source::new("a.ts", text)
    };
    analyzed_source(&source, test);
}

const DECORATED_MEMBERS: &str = "declare const d: any; \
    @d class C { @d(() => C) a; @d(() => C) static b; @d(() => C) m(@d(() => C) p) {} \
    constructor(@d(() => C) q) {} n() { C; } }";

#[test]
fn legacy_decorators_of_members_run_behind_class_declaration() {
    analyzed_with_legacy_decorators(DECORATED_MEMBERS, |s| {
        let around_class = Symbol(s.class_symbol("C"));
        for nth in 0..5 {
            assert_eq!(s.binding("C", nth), around_class, "{nth}");
        }
    });
}

#[test]
fn body_of_class_that_legacy_decorators_store_reads_binding_around_class() {
    let decorated_parameter = "declare const d: any; class C { constructor(@d q) {} n() { C; } }";
    for (text, nth) in [(DECORATED_MEMBERS, 5), (decorated_parameter, 0)] {
        analyzed_with_legacy_decorators(text, |s| {
            assert!(s.bound.inner_class_symbol(s.class("C")).is_none());
            assert_eq!(s.binding("C", nth), Symbol(s.class_symbol("C")));
        });
    }
    let decorated_member = "declare const d: any; class C { @d m(@d p) {} n() { C; } }";
    analyzed_with_legacy_decorators(decorated_member, |s| {
        let inner = s.bound.inner_class_symbol(s.class("C"));
        assert_eq!(s.binding("C", 0), Symbol(inner));
    });
}

#[test]
fn standard_decorators_of_members_run_inside_class_declaration() {
    analyzed("a.ts", DECORATED_MEMBERS, |s| {
        let inner = s.bound.inner_class_symbol(s.class("C"));
        for nth in 0..6 {
            assert_eq!(s.binding("C", nth), Symbol(inner), "{nth}");
        }
    });
}

#[test]
fn value_of_static_field_with_legacy_decorators_runs_behind_class() {
    let text = "declare const d: any; \
        class C { @d static a = () => C; static b = () => C; @d c = () => C; @d static accessor e = () => C; }";
    analyzed_with_legacy_decorators(text, |s| {
        let members: Vec<MemberId> = s.hir[s.class("C")].members.iter().collect();
        let is_behind_class = |member: &MemberId| s.bound.is_field_assigned_behind_class(*member);
        let behind_class: Vec<bool> = members.iter().map(is_behind_class).collect();
        assert_eq!(behind_class, [true, false, false, false]);
        assert_eq!(s.binding("C", 0), Symbol(s.class_symbol("C")));
        let inner = s.bound.inner_class_symbol(s.class("C"));
        for nth in 1..4 {
            assert_eq!(s.binding("C", nth), Symbol(inner), "{nth}");
        }
        let scope = s.bound.field_initializer_scope(members[0]).unwrap();
        assert_eq!(
            s.bound.code_unit(scope),
            CodeUnit::FieldInitializer(members[0])
        );
    });
}

#[test]
fn runtime_parent_of_other_scopes_is_parent() {
    analyzed(
        "a.cjs",
        "with (o) { class C { f = 1; m() { { let a; } } } }",
        |s| {
            for (scope, data) in (0..).map(ScopeId).zip(s.bound.scopes.iter()) {
                assert_eq!(
                    s.bound.runtime_parent_scope(&s.hir, scope),
                    data.parent,
                    "{scope:?}"
                );
            }
        },
    );
}

#[test]
fn implicit_block_symbol_is_visible_from_parameters() {
    analyzed(
        "a.cjs",
        "if (a) function f(x = f) { { function f() {} } f; }",
        |s| {
            let outer = s
                .hir
                .fns
                .iter()
                .position(|func| !func.params.is_empty())
                .unwrap();
            let outer = FnId(outer as u32);
            let [(function, block_symbol)] = s.implicit_block_symbols()[..] else {
                panic!("{:?}", s.implicit_block_symbols());
            };
            assert_eq!(function, outer);
            assert!(s.bound.is_appended_symbol(block_symbol));
            assert_eq!(s.binding("f", 0), Symbol(block_symbol));
            let hoists = s.bound.runtime.annex_b_functions();
            let inner = hoists.iter().find(|hoist| hoist.function != outer).unwrap();
            assert_ne!(inner.var_symbol, block_symbol);
            assert_eq!(s.binding("f", 1), Symbol(inner.var_symbol));
        },
    );
}

fn function_statement(s: &Analyzed<'_>, function: FnId) -> StmtId {
    find_stmts(
        &s.hir,
        |kind| matches!(kind, StmtKind::Fn(declared) if *declared == function),
    )[0]
}

#[test]
fn implicit_block_is_a_scope_around_the_function() {
    analyzed(
        "a.cjs",
        "function g(a) { if (a) function f() { f = 1; return f; } }",
        |s| {
            let function = s.function("f");
            let statement = function_statement(s, function);
            let block = s.bound.own_scope(statement);
            let block_symbol = s.bound.declared_symbol(Decl::Fn(function));
            assert_eq!(
                s.bound.scopes[block.idx()].kind,
                ScopeKind::ImplicitBlock(function)
            );
            assert_eq!(
                s.bound.scopes[s.bound.fns[function.idx()].scope.idx()].parent,
                block
            );
            assert_eq!(
                s.bound.scopes[block.idx()].parent,
                s.bound.scope_of_stmt(statement)
            );
            assert_eq!(
                s.bound.code_unit(block),
                CodeUnit::Function(s.function("g"))
            );
            assert_eq!(s.bound.symbol_scope(block_symbol), block);
            assert!(s.bound.is_appended_symbol(block_symbol));
            assert_eq!(s.binding("f", 0), Symbol(block_symbol));
            assert_eq!(s.binding("f", 1), Symbol(block_symbol));
            assert_eq!(s.bound.stores_to(block_symbol).len(), 1);
            assert_eq!(
                s.bound.binding_stability(block_symbol),
                BindingStability::Stored
            );
            assert_eq!(
                s.bound.initial_state(block_symbol),
                InitialState::Initialized
            );
        },
    );
    analyzed(
        "a.cjs",
        "function g(a) { if (a) function f() { return f; } }",
        |s| {
            let block_symbol = s.bound.declared_symbol(Decl::Fn(s.function("f")));
            assert_eq!(
                s.bound.binding_stability(block_symbol),
                BindingStability::Stable
            );
        },
    );
    for text in [
        "function f() {}",
        "{ function f() {} }",
        "label: function f() {}",
    ] {
        analyzed("a.cjs", text, |s| {
            let statement = function_statement(s, s.function("f"));
            assert_eq!(s.bound.own_scope(statement), ScopeId::NONE, "{text}");
        });
    }
}

#[test]
fn each_clause_has_its_implicit_block() {
    let text = "if (a) function f() {} else function g() {} if (b) function h() {}";
    analyzed("a.cjs", text, |s| {
        let functions = ["f", "g", "h"].map(|name| s.function(name));
        let blocks = s.implicit_block_symbols();
        assert_eq!(
            blocks.iter().map(|block| block.0).collect::<Vec<FnId>>(),
            functions
        );
        for (function, symbol) in blocks {
            let scope = s.bound.symbol_scope(symbol);
            assert_eq!(
                s.bound.scopes[scope.idx()].kind,
                ScopeKind::ImplicitBlock(function)
            );
        }
    });
}

#[test]
fn block_function_has_no_implicit_block_symbol() {
    for text in [
        "{ function f() {} }",
        "function f() {}",
        "label: function f() {}",
    ] {
        analyzed("a.cjs", text, |s| {
            assert_eq!(s.implicit_block_symbols(), [], "{text}");
        });
    }
}

#[test]
fn hoisted_require_initializes_catch_parameter() {
    analyzed(
        "a.cjs",
        r#"try {} catch (e) { var e = require("m"); e; } e;"#,
        |s| {
            let (parameter, variable) = (s.variable("e", 0), s.variable("e", 1));
            assert_ne!(parameter, variable);
            assert_eq!(
                s.bound.initialized_binding(s.pat("e", 1)),
                Symbol(parameter)
            );
            assert_eq!(s.binding("e", 0), Symbol(parameter));
            assert_eq!(s.binding("e", 1), Symbol(variable));
        },
    );
    analyzed("a.cjs", r#"{ var e = require("m"); }"#, |s| {
        assert_eq!(
            s.bound.initialized_binding(s.pat("e", 0)),
            Symbol(s.variable("e", 0))
        );
    });
}

#[test]
fn function_class_is_class_of_member() {
    analyzed(
        "a.ts",
        "class C { m() {} } function f() {} interface I { n(): void }",
        |s| {
            let functions = (0..s.hir.fns.len() as u32).map(FnId);
            let classes: Vec<ClassId> = functions
                .filter_map(|f| s.bound.function_class(f))
                .collect();
            assert_eq!(classes, [s.class("C")]);
        },
    );
}
