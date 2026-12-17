use crate::import_minimatch::Glob;
use crate::import_package_path::read_pkg_up;
use bun_lint::modules::{Lookup, ModuleSystem, Modules};
use bun_lint::paths;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use smallvec::SmallVec;

/// Forbid import statements with CommonJS module.exports.
pub struct NoImportModuleExports {
    exceptions: Vec<Glob>,
}

const NO_IMPORT: &Message = &Message::new(
    "",
    "Cannot use import declarations in modules that export using CommonJS \
     (module.exports = 'foo' or exports.bar = 'hi')",
);

/// `Object.keys(Module._extensions)`
const EXTENSIONS: [&[u8]; 3] = [b".js", b".json", b".node"];

/// `getEntryPoint`: `require.resolve` of the closest `package.json`'s directory. Unlike upstream, this doesn't follow
/// symlinks.
fn get_entry_point(modules: &dyn Modules, file_name: &[u8]) -> Option<Vec<u8>> {
    let (pkg @ Json::Object(_), pkg_path) = read_pkg_up(modules, file_name)? else {
        return None;
    };
    // With no extensions to try, a path only resolves to itself, and only if it's a file.
    let (lookup, module_system) = (Lookup::Node(SmallVec::new()), ModuleSystem::Require);
    let try_file = |path: Vec<u8>| {
        modules
            .resolve_file(&pkg_path, &path, module_system, &lookup)
            .filter(|it| *it == path)
    };
    let try_extensions = |path: &[u8]| {
        EXTENSIONS
            .iter()
            .find_map(|it| try_file([path, *it].concat()))
    };
    let try_index = |directory: &[u8]| try_extensions(&paths::join(directory, b"index"));
    let directory = paths::dirname(&pkg_path);
    // `require.resolve` prefers a file with the directory's name plus an extension, and that file isn't in the
    // directory.
    if try_extensions(directory).is_some() {
        return None;
    }
    // `tryPackage`
    let main = pkg
        .get(b"main")
        .and_then(Json::as_str)
        .filter(|it| !it.is_empty());
    let main = main.map(|it| paths::resolve(directory, it));
    main.and_then(|it| {
        try_file(it.clone())
            .or_else(|| try_extensions(&it))
            .or_else(|| try_index(&it))
    })
    .or_else(|| try_index(directory))
}

/// `hasCJSExportReference && !isImportBinding`
fn has_cjs_export_reference<'a>(file: &'a File<'a>, identifier: Name<'a>) -> bool {
    // `findScope`: the last scope that declares the name, wherever it is.
    let declared = |it: Scope<'a>| it.variable(identifier).filter(|it| it.symbol().is_some());
    let Some(variable) = file.scopes().rev().find_map(declared) else {
        return true;
    };
    variable.scope().kind() == ScopeKind::Module
        && variable.declarations().next().and_then(Declaration::kind)
            != Some(DeclarationKind::ImportBinding)
}

impl NoImportModuleExports {
    /// Records a `MemberExpression` that starts at `start`, if `object` is `module` or `exports`.
    fn record_member<'a>(object: Name<'a>, start: u32, cx: &mut Cx<'a, Self>) {
        for (keyword, first) in &mut cx.state {
            if *keyword == object {
                *first = start.min(*first);
            }
        }
    }

    /// `implements a.b`, and an interface's `extends a.b`: ESTree has a `MemberExpression` there.
    fn record_heritage<'a>(ty: TypeNode<'a>, cx: &mut Cx<'a, Self>) {
        if let TypeKind::Ref { name, .. } = ty.kind()
            && name.len() > 1
            && let Some(object) = name.first()
        {
            Self::record_member(object.name(), object.start(), cx);
        }
    }
}

impl Rule for NoImportModuleExports {
    const META: Meta = Meta::plugin(Plugin::Import, "no-import-module-exports", Kind::Problem)
        .fixable(Fixable::Code)
        .needs_modules();
    const ON: On = On::new()
        .exprs(&[ExprTag::Dot, ExprTag::Index])
        .classes()
        .stmts(&[StmtTag::Interface])
        .finish();
    /// `module` and `exports`, each with the start of the first `MemberExpression` on it.
    type State<'a> = [(Name<'a>, u32); 2];

    fn new(options: &Options) -> Self {
        let exceptions = options.object(0).strings("exceptions");
        let minimatch = |glob: &str| Glob::new(glob.as_bytes());
        NoImportModuleExports {
            exceptions: exceptions.into_iter().map(minimatch).collect(),
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<Self::State<'a>> {
        if !file.has_stmts([StmtTag::Import]) || !file.mentions_any(&["module", "exports"]) {
            return None;
        }
        Some([
            (file.name_of("module"), u32::MAX),
            (file.name_of("exports"), u32::MAX),
        ])
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let (ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. }) = e.kind() else {
            return;
        };
        if let Some(object) = obj.as_ident()
            && cx.state.iter().any(|it| it.0 == object)
            && ast_utils::is_member_expression(e)
        {
            Self::record_member(object, e.span().start, cx);
        }
    }

    fn stmt<'a>(&self, statement: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        if let StmtKind::Interface(interface) = statement.kind() {
            for ty in interface.extends() {
                Self::record_heritage(ty, cx);
            }
        }
    }

    fn class<'a>(&self, class: Class<'a>, cx: &mut Cx<'a, Self>) {
        for ty in class.implements() {
            Self::record_heritage(ty, cx);
        }
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        let file = cx.file();
        let seen = cx
            .state
            .iter()
            .filter(|it| it.1 != u32::MAX && has_cjs_export_reference(file, it.0));
        let (Some(first), Some(modules)) = (seen.map(|it| it.1).min(), file.modules()) else {
            return;
        };
        let file_name = paths::portable(file.path(), file.path());
        let is_exception = self.exceptions.iter().any(|it| it.matches(&file_name));
        if is_exception || get_entry_point(modules, &file_name).is_some_and(|it| it == file_name) {
            return;
        }
        // Upstream reports the imports ESLint has visited before the first such expression, and nothing after it.
        for import_declaration in file
            .stmts_of_kind(StmtTag::Import)
            .filter(|it| it.span().start < first)
        {
            cx.report(import_declaration, NO_IMPORT);
        }
    }
}
