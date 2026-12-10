use bun_ast::ImportKind;

#[derive(Clone, PartialEq, Eq, Debug, Default)]
pub struct ModuleList {
    pub inputs: Vec<ModuleInput>,
    pub entry_point: Option<u32>,
    pub exports: Vec<Vec<u8>>,
    /// The strings whose characters are in the machine code alone, as WTF-8.
    pub inlined_strings: Vec<Vec<u8>>,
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
    /// Of the imported file.
    pub loader: Option<bun_ast::Loader>,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub enum ImportTarget {
    Input(u32),
    External(Vec<u8>),
}
