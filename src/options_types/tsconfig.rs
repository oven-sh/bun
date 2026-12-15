//! The `compilerOptions` of a tsconfig.json that decide how a file becomes JavaScript. `None` is an option it leaves out.

use crate::jsx::{MemberList, Pragma, Runtime, RuntimeDevelopmentPair, defaults};

/// Where in an "extends" chain an option is stated.
#[derive(Clone, Copy, Default, PartialEq, Eq, Debug)]
pub enum ConfigOrigin {
    /// The project's tsconfig.json, and what it reaches by exact paths alone: `"extends": "./base.json"`.
    #[default]
    Project,
    /// A base named by a package, in an array, without ".json" or from inside node_modules, and its own bases.
    /// Bun 1.4 ignores these, so working projects contradict their options.
    SharedBase,
}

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
    /// What `base` states wins.
    pub fn apply_extended_config(&mut self, base: TSConfig) {
        *self = TSConfig {
            emit_decorator_metadata: (base.emit_decorator_metadata)
                .or(self.emit_decorator_metadata),
            experimental_decorators: (base.experimental_decorators)
                .or(self.experimental_decorators),
            preserve_imports_not_used_as_values: (base.preserve_imports_not_used_as_values)
                .or(self.preserve_imports_not_used_as_values),
            preserve_value_imports: (base.preserve_value_imports).or(self.preserve_value_imports),
            use_define_for_class_fields: (base.use_define_for_class_fields)
                .or(self.use_define_for_class_fields),
        };
    }

    pub fn unused_import_flags(self) -> TSUnusedImportFlags {
        TSUnusedImportFlags {
            keep_stmt: self.preserve_imports_not_used_as_values == Some(true),
            keep_values: self.preserve_value_imports == Some(true),
        }
    }
}

/// `compilerOptions.jsx`
#[derive(Clone, Copy, Debug)]
pub enum TSJSX {
    /// "preserve" and "react-native" leave JSX to the next tool, which is Bun with its own options.
    Preserve,
    Transform(RuntimeDevelopmentPair, ConfigOrigin),
}

#[derive(Clone, Default, Debug)]
pub struct TSConfigJSX {
    pub factory: Option<MemberList>,
    pub fragment_factory: Option<MemberList>,
    pub import_source: Option<Box<[u8]>>,
    pub jsx: Option<TSJSX>,
}

impl TSConfigJSX {
    /// What `base` states wins.
    pub fn apply_extended_config(&mut self, base: TSConfigJSX) {
        let derived = core::mem::take(self);
        *self = TSConfigJSX {
            factory: base.factory.or(derived.factory),
            fragment_factory: base.fragment_factory.or(derived.fragment_factory),
            import_source: base.import_source.or(derived.import_source),
            jsx: base.jsx.or(derived.jsx),
        };
    }

    /// The automatic runtime can stand in for `React.createElement`, and also runs files that do not import `React`.
    fn needs_classic_runtime(&self) -> bool {
        let is_custom = |it: &MemberList| it.iter().ne(defaults::FACTORY.iter().copied());
        self.import_source.is_none() && self.factory.as_ref().is_some_and(is_custom)
    }

    pub fn apply_to(&self, options: &mut Pragma) {
        if let Some(TSJSX::Transform(jsx, origin)) = self.jsx
            && (origin == ConfigOrigin::Project
                || jsx.runtime != Runtime::Classic
                || self.needs_classic_runtime())
        {
            options.runtime = jsx.runtime;
            options.runtime_origin = origin;
            options.development = jsx.development.unwrap_or(options.development);
        }
        if let Some(factory) = &self.factory {
            options.factory = factory.clone();
        }
        if let Some(fragment_factory) = &self.fragment_factory {
            options.fragment = fragment_factory.clone();
        }
        if let Some(import_source) = &self.import_source {
            options.package_name = import_source.to_vec().into();
            options.set_import_source();
        }
    }
}
