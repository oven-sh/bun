//! The `compilerOptions` of a tsconfig.json that decide how a file becomes JavaScript. `None` is an option it leaves out.

#[derive(Clone, Copy, Default, Debug)]
pub struct TSConfig {
    pub emit_decorator_metadata: Option<bool>,
    pub experimental_decorators: Option<bool>,
    pub use_define_for_class_fields: Option<bool>,
    /// `importsNotUsedAsValues`, or `verbatimModuleSyntax`, which replaced it.
    pub preserve_imports_not_used_as_values: Option<bool>,
}
