use crate::BundledAst as JSAst;
use crate::mal_prelude::*;
use bun_alloc::ArenaVecExt as _;
use bun_alloc::AstArena;
use bun_ast as js_ast;
use bun_ast::ArrayBinding;
use bun_ast::ImportPhase;
use bun_ast::ImportRecordFlags;
use bun_ast::ImportRecordTag;
use bun_ast::Loc;
use bun_ast::{Binding, E, Expr, ExprNodeList, G, S, Stmt, StmtData, b};
use bun_collections::{HashMap, VecExt};

use crate::linker_context_mod::{LinkerContext, StmtList, StmtListWhich};

/// For CommonJS, all statements are copied `inside_wrapper_suffix` and this returns.
/// The conversion logic is completely different for format .internal_bake_dev
///
/// For ESM, this function populates all three lists:
/// 1. outside_wrapper_prefix: all import statements, unmodified.
/// 2. inside_wrapper_prefix: the import variables and `hmr.updateImport`
/// 3. inside_wrapper_suffix: all non-import statements
///
/// The imports are rewritten at print time to fit the packed array format
/// that the HMR runtime can decode. This encoding is low on JS objects and
/// indentation.
///
/// The closure declares the module and returns its body, so the runtime can link an import cycle before a body runs.
/// 1 ┃ "module/esm": [ [
///   ┃   'module_1', 1, "add",
///   ┃   'module_2', 2, "mul", "div",
///   ┃   'module_3', 0, // bare or import star
///     ], [ "default", "twice" ], [], (hmr) => {
/// 2 ┃   var [module_1, module_2, module_3] = hmr.imports;
///   ┃   hmr.updateImport = [
///   ┃     (module) => (module_1 = module),
///   ┃     (module) => (module_2 = module),
///   ┃     (module) => (module_3 = module),
///   ┃   ];
///   ┃   var result;
///   ┃   function twice(x) { return module_2.mul(x, 2); }
///   ┃   var namespace = hmr.namespace = { twice, default: undefined };
///   ┃   hmr.reexports = ["div", 1, "div", "all", 2, null];
///   ┃   return (() => {
/// 3 ┃     console.log("my module", result = module_1.add(1, module_2.mul(2, 3)));
///   ┃     namespace.default = module_3.something(module_2.div);
///   ┃   });
///     }, false ],
///        ----- "is the module async?" Then the body is an async function.
pub(crate) fn convert_stmts_for_chunk_for_dev_server<'a, 'bump>(
    c: &LinkerContext<'_, 'a>,
    stmts: &mut StmtList,
    part_stmts: &[bun_ast::Stmt],
    bump: &'bump AstArena<'bump>,
    ast: &mut JSAst<'a>,
    namespace: &mut NamespaceStmts,
) {
    let hmr_api_ref = ast.wrapper_ref;
    let hmr_api_id = Expr::init_identifier(hmr_api_ref, Loc::EMPTY);
    let mut esm_decls: bun_alloc::ArenaVec<'bump, ArrayBinding> = bun_alloc::ArenaVec::new_in(bump);
    let mut esm_callbacks: Vec<Expr> = Vec::new();
    let symbols = &c.graph.symbols;
    // The place of each import in `hmr.imports`, or `None` if the barrel optimization left it out.
    let mut import_indices: HashMap<bun_ast::Ref, Option<u32>> = HashMap::default();
    let mut namespace_stmt: Option<Stmt> = None;

    let input_files = &c.parse_graph().input_files;
    let loaders = input_files.items_loader();
    let sources = input_files.items_source();
    for record in ast.import_records.as_mut_slice() {
        if record.path.is_disabled {
            continue;
        }
        if record.source_index.is_valid() && loaders[record.source_index.get() as usize].is_css() {
            record.path.is_disabled = true;
            continue;
        }
        // Make sure the printer gets the resolved path
        if record.source_index.is_valid() {
            record.path = sources[record.source_index.get() as usize].path;
        }
    }

    // Modules which do not have side effects
    for stmt in part_stmts {
        match &stmt.data {
            StmtData::SImport(st) => {
                let record = &mut ast.import_records[st.import_record_index as usize];
                // The HMR runtime throws for a module that has no source.
                let is_source = record.phase == ImportPhase::Source;
                if record.path.is_disabled && !is_source {
                    continue;
                }

                if record.flags.contains(ImportRecordFlags::IS_UNUSED) {
                    // Barrel optimization: this import was deferred (unused submodule).
                    // Don't add to dep array, but declare the namespace ref as an
                    // empty object so body code referencing it doesn't throw.
                    import_indices.insert(st.namespace_ref, None);
                    // SAFETY: `st.items` is an arena-owned fat ptr; len is always sound to read.
                    let items_len = st.items.len();
                    if !st.star_name_loc.is_empty() || items_len > 0 || st.default_name.is_some() {
                        stmts
                            .inside_wrapper_prefix
                            .append_non_dependency(Stmt::allocate(
                                bump,
                                S::Local {
                                    kind: js_ast::LocalKind::KVar,
                                    decls: G::DeclList::from_slice(&[G::Decl {
                                        binding: Binding::alloc(
                                            bump,
                                            b::Identifier {
                                                r#ref: st.namespace_ref,
                                            },
                                            stmt.loc,
                                        ),
                                        value: Some(Expr::allocate(
                                            bump,
                                            E::Object::default(),
                                            stmt.loc,
                                        )),
                                    }]),
                                    ..Default::default()
                                },
                                stmt.loc,
                            ));
                    }
                    continue;
                }

                let is_builtin = record.tag == ImportRecordTag::Builtin
                    || record.tag == ImportRecordTag::Bun
                    || record.tag == ImportRecordTag::Runtime;
                let is_bare_import =
                    st.star_name_loc.is_empty() && st.items.len() == 0 && st.default_name.is_none();

                if is_builtin && !is_source {
                    if !is_bare_import {
                        // hmr.importBuiltin('...') or hmr.require('bun:wrap')
                        let call = Expr::allocate(
                            bump,
                            E::Call {
                                target: Expr::allocate(
                                    bump,
                                    E::Dot {
                                        target: hmr_api_id,
                                        name: if record.tag == ImportRecordTag::Runtime {
                                            b"require".into()
                                        } else {
                                            b"builtin".into()
                                        },
                                        name_loc: stmt.loc,
                                        ..Default::default()
                                    },
                                    stmt.loc,
                                ),
                                args: ExprNodeList::from_slice_in(
                                    &[Expr::allocate(
                                        bump,
                                        E::String {
                                            data: if record.tag == ImportRecordTag::Runtime {
                                                b"bun:wrap".into()
                                            } else {
                                                record.path.pretty.into()
                                            },
                                            ..Default::default()
                                        },
                                        record.range.loc,
                                    )],
                                    bump,
                                ),
                                ..Default::default()
                            },
                            stmt.loc,
                        );

                        // var namespace = ...;
                        stmts
                            .inside_wrapper_prefix
                            .append_non_dependency(Stmt::allocate(
                                bump,
                                S::Local {
                                    kind: js_ast::LocalKind::KVar, // remove a tdz
                                    decls: G::DeclList::from_slice(&[G::Decl {
                                        binding: Binding::alloc(
                                            bump,
                                            b::Identifier {
                                                r#ref: st.namespace_ref,
                                            },
                                            st.star_name_loc.to_nullable().unwrap_or(stmt.loc),
                                        ),
                                        value: Some(call),
                                    }]),
                                    ..Default::default()
                                },
                                stmt.loc,
                            ));
                    }
                } else {
                    let loc = st.star_name_loc.to_nullable().unwrap_or(stmt.loc);
                    import_indices.insert(
                        st.namespace_ref,
                        Some(u32::try_from(esm_callbacks.len()).expect("int cast")),
                    );
                    if is_bare_import {
                        esm_decls.push(ArrayBinding {
                            binding: Binding {
                                data: b::B::BMissing(b::Missing {}),
                                loc: Loc::EMPTY,
                            },
                            default_value: None,
                        });
                        esm_callbacks.push(Expr::allocate(
                            bump,
                            E::Arrow::NOOP_RETURN_UNDEFINED,
                            Loc::EMPTY,
                        ));
                    } else {
                        esm_decls.push(ArrayBinding {
                            binding: Binding::alloc(
                                bump,
                                b::Identifier {
                                    r#ref: st.namespace_ref,
                                },
                                loc,
                            ),
                            default_value: None,
                        });
                        let arrow_args =
                            bun_ast::StoreSlice::new(core::slice::from_ref(bump.alloc(G::Arg {
                                binding: Binding::alloc(
                                    bump,
                                    b::Identifier {
                                        r#ref: ast.module_ref,
                                    },
                                    Loc::EMPTY,
                                ),
                                ..Default::default()
                            })));
                        esm_callbacks.push(Expr::allocate(
                            bump,
                            E::Arrow {
                                args: arrow_args,
                                prefer_expr: true,
                                body: G::FnBody::init_return_expr(
                                    bump,
                                    Expr::allocate(
                                        bump,
                                        E::Binary {
                                            op: js_ast::OpCode::BinAssign,
                                            left: Expr::init_identifier(
                                                st.namespace_ref,
                                                Loc::EMPTY,
                                            ),
                                            right: Expr::init_identifier(
                                                ast.module_ref,
                                                Loc::EMPTY,
                                            ),
                                        },
                                        Loc::EMPTY,
                                    ),
                                ),
                                ..Default::default()
                            },
                            Loc::EMPTY,
                        ));
                    }

                    stmts.append(StmtListWhich::OutsideWrapperPrefix, *stmt);
                }
            }
            _ if namespace_assignment(stmt, hmr_api_ref).is_some() => namespace_stmt = Some(*stmt),
            _ => stmts.append(StmtListWhich::InsideWrapperSuffix, *stmt),
        }
    }

    let callbacks_len = esm_callbacks.len();
    while matches!(esm_decls.last(), Some(item) if matches!(item.binding.data, b::B::BMissing(_))) {
        esm_decls.pop();
    }
    // A module whose imports are all bare has nothing to bind.
    if esm_decls.len() > 0 {
        // var [module_1, module_2] = hmr.imports;
        stmts
            .inside_wrapper_prefix
            .append_non_dependency(Stmt::allocate(
                bump,
                S::Local {
                    kind: js_ast::LocalKind::KVar, // remove a tdz
                    decls: G::DeclList::from_slice(&[G::Decl {
                        binding: Binding::alloc(
                            bump,
                            b::Array {
                                items: bun_ast::StoreSlice::new_mut(
                                    esm_decls.into_bump_slice_mut(),
                                ),
                                has_spread: false,
                                is_single_line: true,
                            },
                            Loc::EMPTY,
                        ),
                        value: Some(Expr::allocate(
                            bump,
                            E::Dot {
                                target: hmr_api_id,
                                name: b"imports".into(),
                                name_loc: Loc::EMPTY,
                                ..Default::default()
                            },
                            Loc::EMPTY,
                        )),
                    }]),
                    ..Default::default()
                },
                Loc::EMPTY,
            ));
        // hmr.updateImport = [ ... ];
        stmts
            .inside_wrapper_prefix
            .append_non_dependency(Stmt::allocate(
                bump,
                S::SExpr {
                    value: Expr::allocate(
                        bump,
                        E::Binary {
                            op: js_ast::OpCode::BinAssign,
                            left: Expr::allocate(
                                bump,
                                E::Dot {
                                    target: hmr_api_id,
                                    name: b"updateImport".into(),
                                    name_loc: Loc::EMPTY,
                                    ..Default::default()
                                },
                                Loc::EMPTY,
                            ),
                            right: Expr::allocate(
                                bump,
                                E::Array {
                                    items: ExprNodeList::from_slice_in(&esm_callbacks, bump),
                                    is_single_line: callbacks_len <= 2,
                                    ..Default::default()
                                },
                                Loc::EMPTY,
                            ),
                        },
                        Loc::EMPTY,
                    ),
                    ..Default::default()
                },
                Loc::EMPTY,
            ));
    }

    if let Some(stmt) = namespace_stmt {
        let (assign, reexports) = take_reexports(symbols, stmt, hmr_api_id, &import_indices, bump);
        namespace.assign = assign;
        namespace.reexports = reexports;
    }
}

/// What `ConvertESMExportsForHmr::finalize` made for the exports of a module.
#[derive(Default)]
pub(crate) struct NamespaceStmts {
    /// `hmr.namespace = { ... }` or `var namespace = hmr.namespace = { ... }`
    pub assign: Option<Stmt>,
    /// `hmr.reexports = [ ... ]`
    pub reexports: Option<Stmt>,
}

/// The object of the `[var namespace =] hmr.namespace = { ... }` statement of `ConvertESMExportsForHmr::finalize`.
pub(super) fn namespace_assignment(
    stmt: &Stmt,
    hmr_api_ref: bun_ast::Ref,
) -> Option<bun_ast::StoreRef<E::Object>> {
    let value = match &stmt.data {
        StmtData::SExpr(st) => st.value,
        StmtData::SLocal(st) => match st.decls.slice() {
            [
                G::Decl {
                    value: Some(value), ..
                },
            ] => *value,
            _ => return None,
        },
        _ => return None,
    };
    let bun_ast::ExprData::EBinary(bin) = value.data else {
        return None;
    };
    if bin.op != js_ast::OpCode::BinAssign {
        return None;
    }
    let bun_ast::ExprData::EDot(dot) = bin.left.data else {
        return None;
    };
    if dot.name.slice() != b"namespace"
        || !matches!(dot.target.data, bun_ast::ExprData::EIdentifier(id) if id.ref_.eql(hmr_api_ref))
    {
        return None;
    }
    match bin.right.data {
        bun_ast::ExprData::EObject(object) => Some(object),
        _ => None,
    }
}

/// Moves each export whose value is an import identifier to the `hmr.reexports` table, or makes it a getter (built-in).
fn take_reexports(
    symbols: &bun_ast::symbol::Map,
    stmt: Stmt,
    hmr_api_id: Expr,
    import_indices: &HashMap<bun_ast::Ref, Option<u32>>,
    bump: &AstArena,
) -> (Option<Stmt>, Option<Stmt>) {
    let object = namespace_assignment(&stmt, hmr_api_id.data.e_identifier().unwrap().ref_)
        .expect("checked by the caller");
    let is_reexport = |property: &G::Property| {
        property.kind == G::PropertyKind::Normal
            && matches!(property.value, Some(value) if matches!(value.data, bun_ast::ExprData::EImportIdentifier(_)))
    };
    if !object.properties.iter().any(is_reexport) {
        return (Some(stmt), None);
    }

    let mut properties = G::PropertyList::with_capacity_in(object.properties.len(), bump);
    let mut table: Vec<Expr> = Vec::new();
    let mut trailing_placeholders = 0;
    for property in object.properties.iter() {
        let placeholders_before = core::mem::take(&mut trailing_placeholders);
        if !is_reexport(property) {
            properties.push(bump, *property);
            continue;
        }
        let key = property.key.unwrap();
        let value = property.value.unwrap();
        let bun_ast::ExprData::EImportIdentifier(id) = value.data else {
            unreachable!()
        };
        // The parser linked the namespace variable of a second import of a path to the first one.
        let index_of = |namespace_ref: bun_ast::Ref| {
            import_indices
                .get(&namespace_ref)
                .or_else(|| import_indices.get(&symbols.follow(namespace_ref)))
                .copied()
        };
        let entry = match symbols
            .get_const(id.ref_)
            .and_then(|symbol| symbol.namespace_alias.as_ref())
        {
            Some(alias) => index_of(alias.namespace_ref).map(|index| {
                (
                    index,
                    Expr::allocate(bump, E::EString::init(alias.alias.slice()), value.loc),
                )
            }),
            None => index_of(id.ref_).map(|index| (index, Expr::init(E::Null {}, value.loc))),
        };
        match entry {
            Some((None, _)) => properties.push(bump, *property),
            Some((Some(index), name)) => {
                // Holds the place of the key, which the runtime would add at the end.
                let mut placeholder = *property;
                placeholder.value = Some(Expr::init(E::Undefined {}, value.loc));
                properties.push(bump, placeholder);
                trailing_placeholders = placeholders_before + 1;
                table.push(key);
                table.push(Expr::init(E::Number::new(f64::from(index)), value.loc));
                table.push(name);
            }
            None => {
                // 'get abc() { return abc }'
                let body = bump.alloc_slice_copy(&[Stmt::allocate(
                    bump,
                    S::Return { value: Some(value) },
                    value.loc,
                )]);
                properties.push(
                    bump,
                    G::Property {
                        kind: G::PropertyKind::Get,
                        key: Some(key),
                        value: Some(Expr::allocate(
                            bump,
                            E::Function {
                                func: G::Fn {
                                    body: G::FnBody {
                                        stmts: bun_ast::StoreSlice::new_mut(body),
                                        loc: value.loc,
                                    },
                                    ..Default::default()
                                },
                            },
                            value.loc,
                        )),
                        ..Default::default()
                    },
                );
            }
        }
    }

    properties.truncate(properties.len() - trailing_placeholders);

    // The runtime makes the object of a module whose exports are all in the table.
    let is_local = matches!(stmt.data, StmtData::SLocal(_));
    let assign = (is_local || properties.len() > 0).then(|| {
        let assign = Expr::assign(
            bump,
            Expr::allocate(
                bump,
                E::Dot {
                    target: hmr_api_id,
                    name: b"namespace".into(),
                    name_loc: Loc::EMPTY,
                    ..Default::default()
                },
                Loc::EMPTY,
            ),
            Expr::allocate(
                bump,
                E::Object {
                    properties,
                    ..Default::default()
                },
                Loc::EMPTY,
            ),
        );
        match &stmt.data {
            StmtData::SLocal(st) => Stmt::allocate(
                bump,
                S::Local {
                    decls: G::DeclList::from_slice(&[G::Decl {
                        binding: st.decls.slice()[0].binding,
                        value: Some(assign),
                    }]),
                    ..Default::default()
                },
                stmt.loc,
            ),
            _ => Stmt::allocate(
                bump,
                S::SExpr {
                    value: assign,
                    ..Default::default()
                },
                stmt.loc,
            ),
        }
    });
    let reexports = (!table.is_empty()).then(|| {
        Stmt::allocate(
            bump,
            S::SExpr {
                value: Expr::assign(
                    bump,
                    Expr::allocate(
                        bump,
                        E::Dot {
                            target: hmr_api_id,
                            name: b"reexports".into(),
                            name_loc: Loc::EMPTY,
                            ..Default::default()
                        },
                        Loc::EMPTY,
                    ),
                    Expr::allocate(
                        bump,
                        E::Array {
                            items: ExprNodeList::from_slice_in(&table, bump),
                            is_single_line: true,
                            ..Default::default()
                        },
                        Loc::EMPTY,
                    ),
                ),
                ..Default::default()
            },
            Loc::EMPTY,
        )
    });
    (assign, reexports)
}
