use bun_ast::ImportKind;
use bun_sema::util::{FxHashSet, SharedSort};

#[derive(Clone, PartialEq, Eq, Debug, Default)]
pub struct ModuleList {
    pub inputs: Vec<ModuleInput>,
    pub entry_point: Option<u32>,
    pub exports: Vec<Vec<u8>>,
    /// The strings whose characters are in the machine code alone, as WTF-8.
    pub inlined_strings: Vec<Vec<u8>>,
}

impl ModuleList {
    /// Files that are no modules, by their paths and sizes. One that is listed already stays as it is.
    pub fn add_files(&mut self, mut files: Vec<(Vec<u8>, u64)>) {
        files.shared_sort();
        let listed = self.inputs.iter().map(|it| it.path.clone());
        let mut listed: FxHashSet<Vec<u8>> = listed.collect();
        files.retain(|(path, _)| listed.insert(path.clone()));
        let inputs = files.into_iter().map(|(path, byte_count)| ModuleInput {
            path,
            byte_count,
            format: None,
            imports: Vec::new(),
            code_byte_count: 0,
        });
        self.inputs.extend(inputs);
    }
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct ModuleInput {
    pub path: Vec<u8>,
    pub byte_count: u64,
    pub format: Option<ModuleFormat>,
    pub imports: Vec<ModuleImport>,
    pub code_byte_count: u64,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum ModuleFormat {
    Esm,
    Cjs,
    Json,
    Css,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct ModuleImport {
    pub target: ImportTarget,
    pub kind: ImportKind,
    pub original: Vec<u8>,
    /// Only of the imports of a page: the trees of the program are freed before the list is made.
    pub attributes: Vec<(Vec<u8>, Vec<u8>)>,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub enum ImportTarget {
    Input(u32, bun_ast::Loader),
    External(Vec<u8>),
}
