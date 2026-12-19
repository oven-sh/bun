#[cfg(test)]
mod tests_of_executables;
#[cfg(test)]
mod tests_of_function_texts;
#[cfg(test)]
mod tests_of_written_tree;

use bun_sema::atom::{Atom, Interner, known};
use bun_sema::bind::{Binding, Bound, CommonJsVariable, Decl, FnOwner, Parent};
use bun_sema::fold::Decisions;
use bun_sema::hir::{
    Chain, Export, ExportId, ExportSpec, ExprFlags, ExprId, ExprKind, File, FileBuilder, Flags,
    FnBody, FnKind, Func, Keyword, MemberKey, NameKind, NodeData, Param, ParamId, PatKind, Prop,
    PropKey, PropKind, ResolutionMode, Span, StmtId, StmtKind, TextRange, TypeNodeId, TypeNodeKind,
    UnOp, VarDecl, VarKind,
};
use bun_sema::import_sites::find_module_printed_as_require;
use bun_sema::resolve::TreeChange;
use bun_sema::session::Arena;
use bun_sema::util::{FxHashSet, SharedSort};
use bun_sort::SortByNumber;

use crate::diagnostics::range_of_node;
use crate::load::react_compiler::module_items::{POSITION, finish_file, put_around_body};

const NAME_PREFIX: &[u8] = b"%export:";
const OBJECT: &[u8] = b"%exports";
const MODULE_OBJECT: &[u8] = b"%module";
const STORED_VALUE: &[u8] = b"value";

pub(crate) struct StoredExports {
    pub(crate) change: TreeChange,
    /// Where the file first uses `exports` or `module` as an object.
    pub(crate) object_use: Option<(u32, u32)>,
}

/// A live use of the free `exports` or of the free `module`.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
struct Mention {
    ident: ExprId,
    variable: CommonJsVariable,
}

/// `exports.name` or `module.exports.name`, where a variable can stand.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
struct SpelledName {
    mention: Mention,
    member: ExprId,
    name: Atom,
}

#[derive(Default, Debug)]
struct Uses {
    /// Of the names that no declaration of the file exports.
    spelled: Vec<SpelledName>,
    /// Of the names that a declaration of the file exports, as `export let name` and `export { name } from "./other"` do.
    declared: Vec<SpelledName>,
    /// What uses the object itself, in source order. That's every use if the file stores to `exports`, `module` or `module.exports`.
    objects: Vec<Mention>,
}

fn find_user(hir: &File<'_>, bound: &Bound<'_>, e: ExprId) -> Option<(ExprId, ExprId)> {
    let written = bound.outermost_type_assertion(hir, e);
    match bound.parent_of_expr(written) {
        Parent::Expr(user) if user.is_some() => Some((written, user)),
        _ => None,
    }
}

fn is_operand_of_typeof(hir: &File<'_>, bound: &Bound<'_>, e: ExprId) -> bool {
    find_user(hir, bound, e).is_some_and(|(_, user)| {
        matches!(
            hir[user].kind,
            ExprKind::Unary {
                op: UnOp::Typeof,
                ..
            }
        )
    })
}

/// `module.require(..)` is a call of `require`, and needs no object for `module`.
fn is_object_of_require_call(hir: &File<'_>, bound: &Bound<'_>, e: ExprId) -> bool {
    find_user(hir, bound, e)
        .is_some_and(|(_, access)| find_module_printed_as_require(hir, bound, access) == Some(e))
}

fn find_member(hir: &File<'_>, bound: &Bound<'_>, object: ExprId) -> Option<(ExprId, Atom)> {
    let (written, member) = find_user(hir, bound, object)?;
    let is_plain = matches!(
        hir[member].kind,
        ExprKind::Dot {
            chain: Chain::No,
            ..
        }
    );
    match hir.member_key(member)? {
        (of, MemberKey::Name(name)) if is_plain && of == written => Some((member, name)),
        _ => None,
    }
}

/// `delete` needs the object, and so does a call, which passes it as `this`.
fn can_be_variable(hir: &File<'_>, bound: &Bound<'_>, member: ExprId, name: Atom) -> bool {
    if name == known::__proto__ {
        return false;
    }
    let Some((written, user)) = find_user(hir, bound, member) else {
        return true;
    };
    match hir[user].kind {
        ExprKind::Unary {
            op: UnOp::Delete, ..
        } => false,
        ExprKind::Call(call) | ExprKind::TaggedTemplate(call) => hir[call].callee != written,
        _ => true,
    }
}

fn is_exported_by_declaration(bound: &Bound<'_>, name: Atom) -> bool {
    let Some(file) = bound.file_symbol.some() else {
        return false;
    };
    let exported = bound.lookup(bound.symbol(file).exports, name);
    // In JavaScript the binder lists the stores themselves too.
    let is_store = |decl: &Decl| matches!(decl, Decl::ExportsProperty(_) | Decl::ModuleExports(_));
    exported.is_some_and(|exported| !bound.symbol(exported).decls.iter().all(is_store))
}

fn classify(hir: &File<'_>, bound: &Bound<'_>, decisions: &Decisions<'_>) -> Uses {
    let mut uses = Uses::default();
    let mut spelled: Vec<SpelledName> = Vec::new();
    let mut replaces_object = false;
    for &(ident, binding) in bound.ident_bindings() {
        let Binding::CommonJs(variable @ (CommonJsVariable::Exports | CommonJsVariable::Module)) =
            binding
        else {
            continue;
        };
        if decisions.is_dead_expr(ident)
            || is_operand_of_typeof(hir, bound, ident)
            || is_object_of_require_call(hir, bound, ident)
        {
            continue;
        }
        let mention = Mention { ident, variable };
        let object = match variable {
            CommonJsVariable::Exports => Some(ident),
            _ => find_member(hir, bound, ident)
                .filter(|&(_, name)| name == known::exports)
                .map(|(object, _)| object),
        };
        let is_stored_to = |e: ExprId| bound.is_stored_to(hir, e);
        replaces_object |= is_stored_to(ident) || object.is_some_and(is_stored_to);
        let member = object
            .and_then(|object| find_member(hir, bound, object))
            .filter(|&(member, name)| can_be_variable(hir, bound, member, name));
        match member {
            Some((member, name)) => spelled.push(SpelledName {
                mention,
                member,
                name,
            }),
            None => uses.objects.push(mention),
        }
    }
    for it in spelled {
        match (replaces_object, is_exported_by_declaration(bound, it.name)) {
            (true, _) => uses.objects.push(it.mention),
            (false, true) => uses.declared.push(it),
            (false, false) => uses.spelled.push(it),
        }
    }
    uses.objects.shared_sort_by_key(|it| hir[it.ident].pos);
    uses
}

/// `None` unless a declaration exports a value under `name`. The name inside is the variable that holds the value, if the file has one.
fn find_exported_variable(hir: &File<'_>, bound: &Bound<'_>, name: Atom) -> Option<Option<Atom>> {
    let exported = bound.lookup(bound.symbol(bound.file_symbol.some()?).exports, name)?;
    let variable_of = |&declaration: &Decl| match declaration {
        Decl::Var(_) | Decl::Fn(_) | Decl::Class(_) | Decl::Enum(_) => {
            Some((name != known::default).then_some(name))
        }
        Decl::ExportSpec(specifier) => {
            let item = hir[specifier];
            let statement = hir[item.export];
            if item.type_only || statement.type_only {
                return None;
            }
            let is_of_file = !statement.has_module_specifier
                && matches!(bound.exported_binding(specifier), Binding::Symbol(_));
            Some(is_of_file.then_some(item.local))
        }
        Decl::Module(_) | Decl::ImportEquals(_) | Decl::ExportStarAs(_) | Decl::ExportExpr(_) => {
            Some(None)
        }
        _ => None,
    };
    let declarations = bound.symbol(exported).decls.iter();
    let mut values = declarations.filter_map(variable_of).peekable();
    values.peek()?;
    Some(values.flatten().next())
}

/// In JavaScript too: the checker gives a variable without a type the types of its stores, which it cannot follow
/// from a file that imports the variable.
fn write_any(file: &mut FileBuilder) -> TypeNodeId {
    file.ty(TypeNodeKind::Keyword(Keyword::Any), POSITION, POSITION)
}

fn declare(file: &mut FileBuilder, name: Atom, init: ExprId) -> VarDecl {
    VarDecl {
        pat: file.pat(PatKind::Ident(name), POSITION, POSITION),
        ty: write_any(file),
        init,
        kind: VarKind::Var,
        flags: Flags::empty(),
        loc: TextRange::default(),
    }
}

fn write_variable(file: &mut FileBuilder, name: Atom, init: ExprId) -> StmtId {
    let declaration = declare(file, name, init);
    let declarations = file.add_var_decls(&[declaration]);
    file.stmt(StmtKind::Var(declarations), POSITION)
}

/// `export { variable as name }` for each name, with its variable. The checker reads the text of the file at a
/// specifier to tell a name from a string and from a reserved word, so each stands at a place that spells its name:
/// the variable at `exports` or `module`, and the name at the name.
fn write_export(file: &mut FileBuilder, hir: &File<'_>, names: &[(&SpelledName, Atom)]) -> StmtId {
    let export = ExportId(file.exports.len() as u32);
    let items: Vec<ExportSpec> = names
        .iter()
        .map(|&(spelled, local)| {
            let local_pos = hir[spelled.mention.ident].pos;
            ExportSpec {
                start: local_pos,
                local,
                exported: spelled.name,
                pos: hir.name_pos(spelled.member),
                type_only: false,
                local_pos,
                end: hir[spelled.member].end,
                export,
            }
        })
        .collect();
    let items = file.add_export_specs(&items);
    let added = file.add_export(Export {
        spec: Atom::NONE,
        has_module_specifier: false,
        items,
        type_only: false,
        mode: ResolutionMode::None,
        stmt: StmtId::NONE,
        attributes: ExprId::NONE,
    });
    debug_assert_eq!(added, export);
    file.has_module_syntax = true;
    file.is_forced_module = false;
    file.stmt(StmtKind::ExportNamed(export), POSITION)
}

fn write_accessor(
    file: &mut FileBuilder,
    kind: PropKind,
    name: Atom,
    params: Span<ParamId>,
    statement: StmtId,
) -> Prop {
    let body = file.list(&[statement]);
    let function = file.add_fn(Func {
        kind: match kind {
            PropKind::Setter => FnKind::Setter,
            _ => FnKind::Getter,
        },
        flags: Flags::empty(),
        name,
        name_pos: POSITION,
        type_params: Span::EMPTY,
        params,
        this_param: ParamId::NONE,
        ret: TypeNodeId::NONE,
        body: FnBody::Block(body),
        anchor: POSITION,
        start: POSITION,
        text_start: POSITION,
        strictness: file.strictness,
    });
    Prop {
        kind,
        key: PropKey::Name(name),
        name_kind: NameKind::Identifier,
        value: file.expr(ExprKind::Fn(function), POSITION, POSITION),
        pos: POSITION,
        start: POSITION,
        end: POSITION,
        postfix_token: 0,
    }
}

/// `get name() { return variable }`, or one that returns `void 0` where the file has no variable for the value.
fn write_getter(file: &mut FileBuilder, place: u32, name: Atom, variable: Option<Atom>) -> Prop {
    let value = match variable {
        Some(variable) => file.expr(ExprKind::Ident(variable), place, place),
        None => {
            let zero = file.number(0.0);
            let operand = file.expr(ExprKind::Number(zero), POSITION, POSITION);
            let op = UnOp::Void;
            file.expr(ExprKind::Unary { op, operand }, POSITION, POSITION)
        }
    };
    let statement = file.stmt(StmtKind::Return(value), POSITION);
    write_accessor(file, PropKind::Getter, name, Span::EMPTY, statement)
}

/// `set name(value) { variable = value }`
fn write_setter(
    file: &mut FileBuilder,
    atoms: &Interner<'_>,
    place: u32,
    name: Atom,
    variable: Atom,
) -> Prop {
    let stored = atoms.intern(STORED_VALUE);
    let parameter = Param {
        pat: file.pat(PatKind::Ident(stored), POSITION, POSITION),
        ty: write_any(file),
        default: ExprId::NONE,
        flags: Flags::empty(),
        pos: POSITION,
        loc: TextRange::default(),
    };
    let params = file.add_params(&[parameter]);
    let target = file.expr(ExprKind::Ident(variable), place, place);
    let value = file.expr(ExprKind::Ident(stored), place, place);
    let store = ExprKind::Assign {
        op: None,
        target,
        value,
    };
    let store = file.expr(store, place, place);
    let statement = file.stmt(StmtKind::Expr(store), POSITION);
    write_accessor(file, PropKind::Setter, name, params, statement)
}

fn write_object(file: &mut FileBuilder, properties: &[Prop]) -> ExprId {
    let properties = file.add_props(properties);
    file.expr(ExprKind::Object(properties), POSITION, POSITION)
}

/// `exports.f = function () {}` names no function, and a store to a variable would.
fn would_name_function(hir: &File<'_>, bound: &Bound<'_>, member: ExprId) -> bool {
    let Some((written, store)) = find_user(hir, bound, member) else {
        return false;
    };
    let ExprKind::Assign { target, value, .. } = hir[store].kind else {
        return false;
    };
    target == written
        && match hir[hir.skip_type_assertions(value)].kind {
            ExprKind::Fn(function) => hir[function].name.is_none(),
            ExprKind::Class(class) => hir[class].name.is_none(),
            _ => false,
        }
}

/// The text of each function and of each class, which `toString()` gives, in the order of the file.
fn find_texts_of_functions(hir: &File<'_>, bound: &Bound<'_>) -> Vec<(u32, u32)> {
    let functions = hir.fns.iter().enumerate();
    let functions = functions.filter_map(|(index, function)| {
        let end = match bound.fns[index].owner {
            FnOwner::Expr(owner) => hir[owner].end,
            FnOwner::Stmt(owner) => hir[owner].loc.end,
            FnOwner::Member(owner) => hir[owner].loc.end,
            FnOwner::Type(_) | FnOwner::None => return None,
        };
        Some((function.text_start, end))
    });
    let classes = hir.classes.iter().enumerate();
    let classes =
        classes.map(|(index, class)| (class.text_start, bound.class_owner[index].end(hir)));
    let mut texts: Vec<(u32, u32)> = functions.chain(classes).collect();
    texts.sort_numbers();
    texts
}

fn is_in_text(texts: &[(u32, u32)], position: u32) -> bool {
    let mut texts = texts.iter();
    texts.any(|&(start, end)| (start..end).contains(&position))
}

/// The first place of the file that is in none of `texts`, which are in the order of the file.
fn find_place_outside(texts: &[(u32, u32)]) -> u32 {
    let mut place = POSITION;
    for &(start, end) in texts {
        if (start..end).contains(&place) {
            place = end;
        }
    }
    place
}

/// `{ exports }` and `({ exports = {} } = value)` take the name of the property from the identifier.
fn write_name_of_object(
    file: &mut FileBuilder,
    hir: &File<'_>,
    bound: &Bound<'_>,
    ident: ExprId,
    name: Atom,
) {
    let value = match bound.parent_of_expr(ident) {
        Parent::Expr(with_default)
            if with_default.is_some()
                && matches!(hir[with_default].kind, ExprKind::Assign { target, .. } if target == ident) =>
        {
            with_default
        }
        _ => ident,
    };
    if let Parent::Prop(property) = bound.parent_of_expr(value)
        && hir[property].kind == PropKind::Shorthand
    {
        file[property].kind = PropKind::Init;
    }
    file[ident].kind = ExprKind::Ident(name);
}

/// Writes a variable and an export for each spelled name, and the variable in the place of the name where no function
/// has its text. What uses the object gets one of the file, which reads and stores those variables, and `module` is an
/// object that holds it.
fn write<'s>(
    arena: &'s Arena,
    atoms: &Interner<'s>,
    hir: &mut File<'s>,
    bound: &Bound<'s>,
    uses: &Uses,
) {
    let tree: &File<'s> = hir;
    let mut file = FileBuilder::from_file(tree);
    let variable_of = |name: Atom| atoms.intern(&[NAME_PREFIX, atoms.bytes(name)].concat());
    let mut seen = FxHashSet::default();
    let spelled = uses.spelled.iter().filter(|it| seen.insert(it.name));
    let spelled: Vec<(&SpelledName, Atom)> = spelled.map(|it| (it, variable_of(it.name))).collect();
    let names: Vec<(Atom, Atom)> = (spelled.iter())
        .map(|&(it, variable)| (it.name, variable))
        .collect();
    let declared = uses.declared.iter().map(|it| it.name);
    let declared: Vec<Atom> = declared.filter(|&name| seen.insert(name)).collect();
    let texts = find_texts_of_functions(tree, bound);
    // A build that reads the text of a function back finds `exports.name` in it, so the tree says the same there.
    let is_of_object = |it: &&SpelledName| {
        would_name_function(tree, bound, it.member) || is_in_text(&texts, tree[it.member].pos)
    };
    let (of_object, of_variables): (Vec<&SpelledName>, Vec<&SpelledName>) =
        (uses.spelled.iter()).partition(is_of_object);
    // What the object is written with is in no text that is read back.
    let place = find_place_outside(&texts);
    let mut mentions: Vec<Mention> = uses.declared.iter().map(|it| it.mention).collect();
    mentions.extend(of_object.iter().map(|it| it.mention));
    mentions.extend(&uses.objects);
    let (object, module) = (atoms.intern(OBJECT), atoms.intern(MODULE_OBJECT));

    let mut before = Vec::new();
    if !names.is_empty() {
        let mut declarations = Vec::with_capacity(names.len());
        for &(_, variable) in &names {
            declarations.push(declare(&mut file, variable, ExprId::NONE));
        }
        let declarations = file.add_var_decls(&declarations);
        before.push(file.stmt(StmtKind::Var(declarations), POSITION));
        before.push(write_export(&mut file, tree, &spelled));
    }
    if !mentions.is_empty() {
        let mut properties = Vec::with_capacity(2 * names.len() + declared.len());
        for &(name, variable) in &names {
            properties.push(write_getter(&mut file, place, name, Some(variable)));
            properties.push(write_setter(&mut file, atoms, place, name, variable));
        }
        for &name in &declared {
            // As in a bundle, a store to the name throws.
            if let Some(variable) = find_exported_variable(tree, bound, name) {
                properties.push(write_getter(&mut file, place, name, variable));
            }
        }
        let init = write_object(&mut file, &properties);
        before.push(write_variable(&mut file, object, init));
    }
    let names_module = |it: &Mention| it.variable == CommonJsVariable::Module;
    if mentions.iter().any(names_module) {
        let property = Prop {
            kind: PropKind::Init,
            key: PropKey::Name(known::exports),
            name_kind: NameKind::Identifier,
            value: file.expr(ExprKind::Ident(object), place, place),
            pos: POSITION,
            start: POSITION,
            end: POSITION,
            postfix_token: 0,
        };
        let init = write_object(&mut file, &[property]);
        before.push(write_variable(&mut file, module, init));
    }
    put_around_body(&mut file, &before, &[]);

    for it in of_variables {
        file[it.member].kind = ExprKind::Ident(variable_of(it.name));
        file.expr_flags[it.member.idx()] &= ExprFlags::PARENTHESIZED;
    }
    for mention in mentions {
        let name = match names_module(&mention) {
            true => module,
            false => object,
        };
        write_name_of_object(&mut file, tree, bound, mention.ident, name);
    }
    *hir = finish_file(file, arena, atoms);
}

/// Makes exports of the names that an ES module stores in the free `exports` and `module.exports`, so that no live
/// identifier but an operand of `typeof` and the `module` of a call of `module.require` names either object.
pub(crate) fn export_stored_names<'s>(
    arena: &'s Arena,
    atoms: &Interner<'s>,
    hir: &mut File<'s>,
    bound: &Bound<'s>,
    decisions: &Decisions<'s>,
) -> StoredExports {
    let tree: &File<'s> = hir;
    let uses = classify(tree, bound, decisions);
    if uses.spelled.is_empty() && uses.declared.is_empty() && uses.objects.is_empty() {
        return StoredExports {
            change: TreeChange::Unchanged,
            object_use: None,
        };
    }
    let object_use = uses.objects.first().map(|first| {
        let of_module = find_member(tree, bound, first.ident).filter(|&(_, name)| {
            first.variable == CommonJsVariable::Module && name == known::exports
        });
        let used = of_module.map_or(first.ident, |(member, _)| member);
        range_of_node(tree, NodeData::Expr(used))
    });
    write(arena, atoms, hir, bound, &uses);
    StoredExports {
        change: TreeChange::Changed,
        object_use,
    }
}

#[cfg(test)]
mod tests {
    use super::{SpelledName, classify};
    use crate::compile::testing::{default_settings, with_loaded_build};
    use crate::load::ProjectId;

    fn sort_uses(text: &str) -> (Vec<u8>, Vec<u8>, usize) {
        let files = [("main.js", text), ("other.js", "export const sep = '/';")];
        with_loaded_build(&files, &default_settings(), |_, loaded| {
            let files = loaded.project(ProjectId::Application).loaded.files();
            let file = files.by_path.get(&b"/project/main.js"[..]);
            let file = file.expect("the file is in the program");
            let (hir, bound) = (files.hir(file), files.bound(file));
            let uses = classify(hir, bound, &files.analysis(file).decisions);
            let names_of = |uses: &[SpelledName]| {
                let names = uses.iter().map(|it| files.atoms.bytes(it.name));
                names.collect::<Vec<&[u8]>>().join(&b' ')
            };
            (
                names_of(&uses.spelled),
                names_of(&uses.declared),
                uses.objects.len(),
            )
        })
    }

    #[test]
    fn each_use_is_a_spelled_name_a_declared_name_or_the_object() {
        let rows: &[(&str, &[u8], &[u8], usize)] = &[
            ("export const z = 1;", b"", b"", 0),
            (
                "export const z = 1; exports.a = 1; module.exports.b = exports.a;",
                b"a b a",
                b"",
                0,
            ),
            (
                "export const z = 1; exports.a++; exports.b += 2; exports.c, typeof exports.d;",
                b"a b c d",
                b"",
                0,
            ),
            (
                "export const z = 1; for (exports.a of [z]); [exports.b] = [z]; new exports.c();",
                b"a b c",
                b"",
                0,
            ),
            (
                "export const z = 1; function late() { module.exports.a = z; }",
                b"a",
                b"",
                0,
            ),
            (
                "await 0; exports.a = 1; module.exports.b = 2;",
                b"a b",
                b"",
                0,
            ),
            (
                "import { sep } from './other.js'; export const z = sep; exports.sep = 3;",
                b"sep",
                b"",
                0,
            ),
            (
                "export let b = 2; exports.b = 3; exports.a = exports.b;",
                b"a",
                b"b b",
                0,
            ),
            (
                "const q = 1; export { q as b }; exports.b; exports.q = 2;",
                b"q",
                b"b",
                0,
            ),
            (
                "import { sep } from './other.js'; export { sep }; exports.sep = 3;",
                b"",
                b"sep",
                0,
            ),
            (
                "export { sep } from './other.js'; exports.sep = 3;",
                b"",
                b"sep",
                0,
            ),
            (
                "export * as ns from './other.js'; exports.ns = 3;",
                b"",
                b"ns",
                0,
            ),
            ("export default 5; exports.default = 3;", b"", b"default", 0),
            (
                "export const z = 1; exports.a = 1; Object.assign(module.exports, { b: 2 });",
                b"a",
                b"",
                1,
            ),
            (
                "export const z = 1; exports[z] = 1; exports['a-b'] = 1; delete exports.a;",
                b"",
                b"",
                3,
            ),
            (
                "export const z = 1; const e = exports; module.hot; module.id; exports.a = z;",
                b"a",
                b"",
                3,
            ),
            (
                "export const z = 1; exports.f(); exports.g``; exports?.a; exports.__proto__ = null;",
                b"",
                b"",
                4,
            ),
            (
                "export const z = 1; exports.a = 1; module.exports = {}; module.exports.b = 2;",
                b"",
                b"",
                3,
            ),
            (
                "export const z = 1; exports.a = 1; exports = {};",
                b"",
                b"",
                2,
            ),
            (
                "export const z = 1; module.exports.a = 1; module = {};",
                b"",
                b"",
                2,
            ),
            (
                "export const z = 1; if (false) { exports.a = 1; module.exports = {}; }",
                b"",
                b"",
                0,
            ),
            (
                "export const z = typeof exports + typeof module;",
                b"",
                b"",
                0,
            ),
            (
                "export const z = 1; module.require('./other.js'); exports.a = module.require('./other.js');",
                b"a",
                b"",
                0,
            ),
            (
                "export const z = 1; const load = module.require; module?.require('./other.js');",
                b"",
                b"",
                2,
            ),
            (
                "export const z = 1; module = {}; module.require('./other.js');",
                b"",
                b"",
                1,
            ),
        ];
        for &(text, spelled, declared, objects) in rows {
            let expected = (spelled.to_vec(), declared.to_vec(), objects);
            assert_eq!(sort_uses(text), expected, "{text}");
        }
    }
}
