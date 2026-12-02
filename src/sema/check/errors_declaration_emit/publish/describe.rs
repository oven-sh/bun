//! A declaration file for a module that has none: a JSON file, or `declare module "*.txt"`.

use super::*;

impl<'p, 's> Checker<'p, 's> {
    /// The declarations of `module` that don't augment it, and its name.
    pub(super) fn ambient_blocks(
        &self,
        module: Sym,
    ) -> impl Iterator<Item = (FileId, ModuleId, &'p [u8])> + use<'p, 's> {
        let (files, atoms) = (self.files(), self.atoms());
        (files.decls_of(module).into_iter()).filter_map(move |(file, decl)| {
            let Decl::Module(block) = decl else {
                return None;
            };
            let ModuleName::String(name) = files.hir(file)[block].name else {
                return None;
            };
            let name = atoms.bytes(name);
            (strings::contains_char(name, b'*') || !files.module(file).is_module())
                .then_some((file, block, name))
        })
    }

    /// True if `module` is what a pattern declares, and what `declare module "./a.txt"` adds for that name.
    pub fn is_augmented_match(&self, module: Sym) -> bool {
        self.files().decls_of(module).len() > self.ambient_blocks(module).count()
    }

    pub fn files_that_declare(&self, module: Sym) -> Vec<FileId> {
        self.ambient_blocks(module).map(|it| it.0).collect()
    }

    pub fn describe_json(&mut self, module: Sym) -> Vec<u8> {
        // Its exports are the properties of its value, which `require()` returns.
        let value = self.resolve_external_module_symbol(module);
        let ty = self.type_of_alias_target(value);
        let at = Enclosing::at_scope(module.file, ScopeId(0));
        let flags = DECLARATION_EMIT_NODE_BUILDER_FLAGS | IGNORE_ERRORS | ANY_LENGTH;
        self.declaration_indent = Some(0);
        let ty = to_valid_utf8(self.type_to_type_node(ty, Some(at), flags, None));
        self.declaration_indent = None;
        cat!(b"declare const value: ", ty, b";\nexport = value;\n")
    }

    /// The blocks of a `DeclaredImport::Ambient` as they are, but for the module `name`, which is quoted.
    pub fn rename_ambient_module(&self, module: Sym, name: &[u8]) -> Vec<(FileId, Vec<u8>)> {
        let renamed = self.ambient_blocks(module).map(|(file, block, _)| {
            let hir = self.hir(file);
            let (start, end) = (hir[block].name_pos, hir[hir[block].stmt].loc.end);
            let text = (hir.text.get(start as usize..end as usize)).unwrap_or_default();
            let body =
                strings::index_of_char_usize(text, b'{').map_or(&b"{}"[..], |at| &text[at..]);
            (file, cat!(b"declare module ", name, b" ", body, b"\n"))
        });
        renamed.collect()
    }

    /// A declaration file for a `DeclaredImport::Ambient`, in parts. The specifiers of a part are those of its file.
    /// `None`: each block is a scope, and in one file a name would mean something else.
    pub fn describe_ambient_module(&self, module: Sym) -> Option<Vec<(FileId, Vec<u8>)>> {
        let files = self.files();
        let mut blocks: Vec<_> = self.ambient_blocks(module).collect();
        let has_export_assignment = |&&(file, block, _): &&(FileId, ModuleId, &[u8])| {
            let hir = files.hir(file);
            (hir.ids(hir[block].body)).any(|it| matches!(hir[it].kind, StmtKind::ExportAssign(_)))
        };
        if let Some(&only) = blocks.iter().find(has_export_assignment) {
            let adds_types = |&(file, block, _): &(FileId, ModuleId, &[u8])| {
                let hir = files.hir(file);
                let statements = hir.ids(hir[block].body);
                (file, block) != (only.0, only.1)
                    && (statements.flat_map(|it| names_declared_by(hir, it))).any(|it| {
                        it.0 != known::default
                            && it.1.intersects(SymFlags::TYPE | SymFlags::NAMESPACE)
                    })
            };
            if blocks.iter().any(adds_types) {
                return None;
            }
            blocks = vec![only];
        }
        let mut copied: Vec<Copied> = Vec::new();
        let mut declared: Vec<Declared> = Vec::new();
        let mut dropped: Vec<Declared> = Vec::new();
        for (index, &(file, block, _)) in blocks.iter().enumerate() {
            let hir = files.hir(file);
            let by_earlier_blocks = declared.len();
            let exports_all = !has_export_declarations(hir, hir[block].body);
            for statement in hir.ids(hir[block].body) {
                // `vite/client` and the project both declare `*.svg`. The first declaration of a name counts.
                let is_taken = |it: &Declared| {
                    (declared[..by_earlier_blocks].iter()).any(|by| {
                        by.name == it.name
                            && (by.is_private
                                || it.is_private
                                || by.includes.intersects(it.excludes))
                    })
                };
                let names = self.names_declared_by(file, statement, index, exports_all);
                let (taken, new): (Vec<_>, Vec<_>) = names.into_iter().partition(is_taken);
                let is_import = matches!(hir[statement].kind, StmtKind::Import(_));
                // The overloads of a later block come first.
                let is_overload = |it: &Declared| {
                    it.includes == SymFlags::FUNCTION
                        && (declared[..by_earlier_blocks].iter())
                            .any(|by| by.name == it.name && by.includes == it.includes)
                };
                if !taken.is_empty() && !new.is_empty() && !is_import || new.iter().any(is_overload)
                {
                    return None;
                }
                if taken.is_empty() || !new.is_empty() {
                    declared.extend(new);
                    copied.push(Copied {
                        file,
                        statement,
                        block: index,
                        is_exported: exports_all,
                        taken: taken.iter().map(|it| it.name).collect(),
                    });
                }
                dropped.extend(taken);
            }
        }
        let means_the_same = |block: usize, name: Atom| {
            let own = (dropped.iter()).find(|it| it.block == block && it.name == name);
            let mut others = (declared.iter()).filter(|it| it.block != block && it.name == name);
            others.all(|other| match own {
                Some(own) => !own.is_private && !other.is_private || own.meaning == other.meaning,
                None => !other.is_private,
            })
        };
        let exports = dropped.iter().filter(|it| !it.is_private);
        let used = (copied.iter()).flat_map(|it| {
            names_used_by(files.hir(it.file), it.statement).map(|name| (it.block, name))
        });
        if !(exports.map(|it| (it.block, it.name)).chain(used))
            .all(|(block, name)| means_the_same(block, name))
        {
            return None;
        }
        let mut parts: Vec<(FileId, Vec<u8>)> = Vec::new();
        for of_file in copied.chunk_by(|a, b| a.file == b.file) {
            let mut text = Vec::new();
            for it in of_file {
                let at = (it.file, it.statement);
                self.write_at_top_level(at, it.is_exported, &it.taken, &mut text);
            }
            parts.push((of_file[0].file, text));
        }
        let has_export_declarations = |&(file, block, _): &(FileId, ModuleId, &[u8])| {
            has_export_declarations(files.hir(file), files.hir(file)[block].body)
        };
        if !blocks.iter().any(has_export_declarations) {
            match parts.last_mut() {
                Some(last) => last.1.extend_from_slice(b"export {};\n"),
                None => parts.push((module.file, b"export {};\n".to_vec())),
            }
        }
        Some(parts)
    }

    fn names_declared_by(
        &self,
        file: FileId,
        statement: StmtId,
        block: usize,
        exports_all: bool,
    ) -> Vec<Declared> {
        let hir = self.hir(file);
        let Stmt { kind, start, loc } = hir[statement];
        let modifiers = hir.modifiers_to_flags(hir.stmt_modifiers(statement));
        let is_private = |name: Atom| match kind {
            _ if name == known::default => false,
            StmtKind::ExportNamed(_) | StmtKind::ExportStar { .. } => false,
            _ if modifiers.contains(Flags::EXPORT) => modifiers.contains(Flags::DEFAULT),
            StmtKind::Import(_) | StmtKind::ImportEquals(_) => true,
            _ => !exports_all,
        };
        let meaning = |name: Atom| match kind {
            StmtKind::Import(import) => {
                let import = &hir[import];
                let imported = match import.named.iter().find(|&it| hir[it].local == name) {
                    Some(named) => self.atoms().bytes(hir[named].imported),
                    None if name == import.namespace => b"*",
                    None => b"default",
                };
                cat!(imported, b" from ", self.atoms().bytes(import.spec))
            }
            _ => {
                (hir.text.get(start as usize..loc.end as usize)).map_or(Vec::new(), <[u8]>::to_vec)
            }
        };
        (names_declared_by(hir, statement).into_iter())
            .map(|(name, includes, excludes)| Declared {
                name,
                includes,
                excludes,
                block,
                is_private: is_private(name),
                meaning: meaning(name),
            })
            .collect()
    }

    /// Such a statement starts with `export` or `declare`. `taken`: the names that an import doesn't bind again.
    pub(super) fn write_at_top_level(
        &self,
        (file, statement): (FileId, StmtId),
        is_exported: bool,
        taken: &[Atom],
        out: &mut Vec<u8>,
    ) {
        let hir = self.hir(file);
        let Stmt { kind, start, loc } = hir[statement];
        let text =
            |from: u32, to: u32| hir.text.get(from as usize..to as usize).unwrap_or_default();
        for line in strings::split(text(loc.pos, start), b"\n").map(<[u8]>::trim_ascii) {
            if !line.is_empty() && !line.starts_with(b"/// <") && !line.starts_with(b"#!") {
                let indent: &[u8] = if line.starts_with(b"*") { b" " } else { b"" };
                out.extend(cat!(indent, line, b"\n"));
            }
        }
        if let StmtKind::Import(import) = kind
            && !taken.is_empty()
        {
            let import = &hir[import];
            let is_new = |name: Atom| name.is_some() && !taken.contains(&name);
            let named = (import.named.iter().map(|it| &hir[it]))
                .filter(|it| is_new(it.local))
                .map(|it| text(it.start, it.end));
            let named = named.collect::<Vec<_>>().join(&b", "[..]);
            let name = |it: Atom| self.atoms().bytes(it);
            let bindings = [
                is_new(import.default).then(|| name(import.default).to_vec()),
                is_new(import.namespace).then(|| cat!(b"* as ", name(import.namespace))),
                (!named.is_empty()).then(|| cat!(b"{ ", named, b" }")),
            ];
            let bindings: Vec<Vec<u8>> = bindings.into_iter().flatten().collect();
            let keyword: &[u8] = match import.type_only {
                true => b"import type ",
                false => b"import ",
            };
            let from = text(import.clause_end, loc.end);
            out.extend(cat!(keyword, bindings.join(&b", "[..]), from, b"\n"));
            return;
        }
        let modifiers = hir.modifiers_to_flags(hir.stmt_modifiers(statement));
        let is_named = match kind {
            StmtKind::Module(it) => matches!(hir[it].name, ModuleName::Ident(_)),
            _ => true,
        };
        let modifier: &[u8] = match kind {
            StmtKind::Var(_)
            | StmtKind::Fn(_)
            | StmtKind::Class(_)
            | StmtKind::Interface(_)
            | StmtKind::TypeAlias(_)
            | StmtKind::Enum(_)
            | StmtKind::Module(_)
                if !modifiers.contains(Flags::EXPORT) =>
            {
                match is_exported && is_named {
                    true => b"export ",
                    false if modifiers.contains(Flags::AMBIENT) => b"",
                    false => b"declare ",
                }
            }
            _ => b"",
        };
        out.extend(cat!(modifier, text(start, loc.end), b"\n"));
    }
}

/// A statement that `describe_ambient_module` writes.
struct Copied {
    file: FileId,
    statement: StmtId,
    block: usize,
    /// It's in a block that exports all that it declares.
    is_exported: bool,
    /// The names that it declares and that an earlier block has taken.
    taken: Vec<Atom>,
}

struct Declared {
    name: Atom,
    /// As for `declareSymbol`.
    includes: SymFlags,
    excludes: SymFlags,
    block: usize,
    /// Only its block sees it.
    is_private: bool,
    /// Equal for two declarations of the same thing.
    meaning: Vec<u8>,
}

fn names_used_by<'a>(hir: &'a hir::File, statement: StmtId) -> impl Iterator<Item = Atom> + 'a {
    let range = hir[statement].start..hir[statement].loc.end;
    let in_types = (hir.names.iter())
        .filter(|it| !it.is_qualified())
        .map(|it| (it.text, it.pos()));
    // `extends A`, `export default a`
    let in_expressions = hir.exprs.iter().filter_map(|it| match it.kind {
        ExprKind::Ident(name) => Some((name, it.pos)),
        _ => None,
    });
    let in_exports = (hir.exports.iter())
        .filter(|it| !it.has_module_specifier)
        .flat_map(|it| it.items.iter())
        .map(|it| (hir[it].local, hir[it].local_pos));
    (in_types.chain(in_expressions).chain(in_exports))
        .filter(move |it| range.contains(&it.1))
        .map(|it| it.0)
}

/// With `default` for a default export and for `export =`.
pub(super) fn names_declared_by(
    hir: &hir::File,
    statement: StmtId,
) -> Vec<(Atom, SymFlags, SymFlags)> {
    let anything = (SymFlags::all(), SymFlags::all());
    let (names, (includes, excludes)) = match hir[statement].kind {
        StmtKind::Var(declarations) => {
            let mut bound = Vec::new();
            for declaration in declarations.iter() {
                hir::names_bound_by(hir, hir[declaration].pat, &mut bound);
            }
            let names = bound.into_iter().map(|it| it.0).collect();
            (names, (SymFlags::VARIABLE, SymFlags::VALUE))
        }
        StmtKind::Fn(it) => (
            vec![hir[it].name],
            (SymFlags::FUNCTION, SymFlags::FUNCTION_EXCLUDES),
        ),
        StmtKind::Class(it) => (
            vec![hir[it].name],
            (SymFlags::CLASS, SymFlags::CLASS_EXCLUDES),
        ),
        StmtKind::Interface(it) => (
            vec![hir[it].name],
            (SymFlags::INTERFACE, SymFlags::INTERFACE_EXCLUDES),
        ),
        StmtKind::TypeAlias(it) => (
            vec![hir[it].name],
            (SymFlags::TYPE_ALIAS, SymFlags::TYPE_ALIAS_EXCLUDES),
        ),
        StmtKind::Enum(it) => (
            vec![hir[it].name],
            (SymFlags::REGULAR_ENUM, SymFlags::REGULAR_ENUM_EXCLUDES),
        ),
        StmtKind::Module(it) => match hir[it].name {
            ModuleName::Ident(name) => {
                (vec![name], (SymFlags::NAMESPACE_MODULE, SymFlags::empty()))
            }
            _ => (Vec::new(), anything),
        },
        StmtKind::Import(it) => {
            let named = hir[it].named.iter().map(|named| hir[named].local);
            let names = named.chain([hir[it].default, hir[it].namespace]);
            (names.collect(), anything)
        }
        StmtKind::ImportEquals(it) => (vec![hir[it].name], anything),
        StmtKind::ExportNamed(it) => {
            let names = hir[it].items.iter().map(|item| hir[item].exported);
            (names.collect(), anything)
        }
        StmtKind::ExportStar { alias, .. } => (vec![alias], anything),
        StmtKind::ExportDefault(_) | StmtKind::ExportAssign(_) => (vec![known::default], anything),
        _ => (Vec::new(), anything),
    };
    let is_default =
        (hir.modifiers_to_flags(hir.stmt_modifiers(statement))).contains(Flags::DEFAULT);
    (names.into_iter())
        .filter(|name| name.is_some())
        .map(|name| (name, includes, excludes))
        .chain(is_default.then_some((known::default, anything.0, anything.1)))
        .collect()
}
