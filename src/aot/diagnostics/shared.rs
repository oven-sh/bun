use bun_sema::messages::Category;

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Severity {
    Error,
    Warning,
    Note,
}

impl Severity {
    pub fn category(self) -> Category {
        match self {
            Severity::Error => Category::Error,
            Severity::Warning | Severity::Note => Category::Warning,
        }
    }
}
