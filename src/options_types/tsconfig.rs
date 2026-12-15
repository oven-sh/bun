//! The `compilerOptions` of a tsconfig.json that decide how a file becomes JavaScript. `None` is an option it leaves out.

#[derive(Clone, Copy, Default, Debug)]
pub struct TSConfig {
    pub emit_decorator_metadata: Option<bool>,
    pub experimental_decorators: Option<bool>,
    /// "importsNotUsedAsValues" is "preserve" or "error".
    pub preserve_imports_not_used_as_values: Option<bool>,
    pub preserve_value_imports: Option<bool>,
    pub use_define_for_class_fields: Option<bool>,
}

/// What is left of `import { unused } from "a"` and `import { type T } from "b"`. By default, nothing.
#[derive(Clone, Copy, Default, Debug)]
pub struct TSUnusedImportFlags {
    /// `import "a"` and `import "b"`
    pub keep_stmt: bool,
    /// `import { unused } from "a"`
    pub keep_values: bool,
}

impl TSConfig {
    pub fn unused_import_flags(self) -> TSUnusedImportFlags {
        TSUnusedImportFlags {
            keep_stmt: self.preserve_imports_not_used_as_values == Some(true),
            keep_values: self.preserve_value_imports == Some(true),
        }
    }
}
