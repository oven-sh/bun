use crate::ast::{Class, Export, ExportSpec, Flags, Import, ImportPhase, ImportSpec, List, Stmt};
use bun_sema::hir::{self, ExportSpecForm, NamespaceForm};

/// The word that a [`Class`] is declared with.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum ClassKeyword {
    Class,
    Struct,
}

impl ClassKeyword {
    pub fn text(self) -> &'static str {
        match self {
            ClassKeyword::Class => "class",
            ClassKeyword::Struct => "struct",
        }
    }
}

impl Class<'_> {
    #[inline]
    pub fn keyword(self) -> ClassKeyword {
        match self.flags().contains(Flags::STRUCT) {
            true => ClassKeyword::Struct,
            false => ClassKeyword::Class,
        }
    }
}

impl Stmt<'_> {
    /// The phase of an `ExportNamed` or an `ExportStar`.
    #[inline]
    pub fn export_phase(self) -> ImportPhase {
        match self.modifiers().iter().any(|it| it.flag() == Flags::DEFER) {
            true => ImportPhase::Defer,
            false => ImportPhase::Evaluation,
        }
    }
}

impl<'a> Import<'a> {
    /// The `a` and `b` of `import { a, b } as c`.
    #[inline]
    pub fn exports_filter(self) -> Option<List<'a, ImportSpec<'a>>> {
        (self.namespace_form() == NamespaceForm::Filter).then(|| self.named())
    }
}

/// A specifier of an export that isn't in braces.
#[derive(Copy, Clone)]
pub enum StandaloneSpecifier<'a> {
    /// The `a` of `export a from "m"`
    Default,
    /// `* as a`
    Namespace,
    /// `{ a, b } as c`, with `a` and `b`
    FilteredNamespace(List<'a, ExportSpec<'a>>),
}

impl<'a> ExportSpec<'a> {
    #[inline]
    fn is_standalone(self) -> bool {
        self.form() != ExportSpecForm::InBraces
    }

    pub fn standalone(self) -> Option<StandaloneSpecifier<'a>> {
        Some(match self.form() {
            ExportSpecForm::InBraces => return None,
            ExportSpecForm::Default => StandaloneSpecifier::Default,
            ExportSpecForm::Namespace => StandaloneSpecifier::Namespace,
            ExportSpecForm::FilteredNamespace => {
                StandaloneSpecifier::FilteredNamespace(self.export().names_in_braces())
            }
        })
    }
}

impl<'a> Export<'a> {
    pub fn standalone_specifiers(self) -> impl Iterator<Item = ExportSpec<'a>> {
        let (first, last) = (self.items().first(), self.items().last());
        let ends = first.into_iter().chain(last.filter(|_| first != last));
        ends.filter(|it| it.is_standalone())
    }

    /// Babel's `ExportSpecifier`s.
    pub fn grouped_specifiers(self) -> List<'a, ExportSpec<'a>> {
        match self.items().last().is_some_and(ExportSpec::is_standalone) {
            true => List::empty(self.stmt().file),
            false => self.names_in_braces(),
        }
    }

    fn names_in_braces(self) -> List<'a, ExportSpec<'a>> {
        let (file, items) = (self.stmt().file, self.items());
        let (Some(first), Some(last)) = (items.first(), items.last()) else {
            return items;
        };
        let start = first.id.0 + u32::from(first.is_standalone());
        let end = last.id.0 + u32::from(!last.is_standalone());
        List::run(
            file,
            hir::Span::<hir::ExportSpecId>::new(start, end.saturating_sub(start)),
        )
    }
}
