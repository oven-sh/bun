use bun_lint::prelude::*;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Never,
    Always,
}

/// Require or disallow Unicode byte order mark (BOM).
pub struct UnicodeBom {
    mode: Mode,
}

const EXPECTED: &Message = &Message::new("expected", "Expected Unicode BOM (Byte Order Mark).");
const UNEXPECTED: &Message =
    &Message::new("unexpected", "Unexpected Unicode BOM (Byte Order Mark).");

const BOM: &str = "\u{FEFF}";

impl Rule for UnicodeBom {
    const META: Meta = Meta::eslint("unicode-bom", Kind::Layout).fixable(Fixable::Whitespace);
    const ON: On = On::new().finish();
    type State<'a> = ();

    fn new(options: &Options) -> Self {
        UnicodeBom {
            mode: if options.str(0) == Some("always") { Mode::Always } else { Mode::Never },
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        (file.has_bom() != (self.mode == Mode::Always)).then_some(())
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        let has_bom = cx.file().has_bom();
        if !has_bom && self.mode == Mode::Always {
            cx.report_at(0, EXPECTED)
                .fix(|fixer| fixer.insert_before(Span::empty(0), BOM));
        } else if has_bom && self.mode == Mode::Never {
            cx.report_at(0, UNEXPECTED)
                .fix(|fixer| fixer.remove(Span::new(0, BOM.len() as u32)));
        }
    }
}
