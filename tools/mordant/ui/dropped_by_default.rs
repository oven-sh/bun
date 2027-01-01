// edition:2024
#![allow(dead_code, never_read, never_set, mordant_state, mordant_checks, mordant_naming, mordant_duplication)]

#[derive(Clone, Default)]
struct Print {
    width: u8,
    indent: u8,
    name: String,
    quote: u8,
    depth: u16,
}

struct Source {
    width: u8,
    indent: u8,
    name: String,
    quote: u8,
    depth: u32,
}

fn source(n: u8) -> Source {
    Source {
        width: n,
        indent: n,
        name: n.to_string(),
        quote: n,
        depth: n.into(),
    }
}

fn print(it: &Print) -> usize {
    usize::from(it.width ^ it.indent ^ it.quote) ^ it.name.len() ^ usize::from(it.depth)
}

fn forgets(from: &Source) -> Print {
    Print {
        width: from.width,
        indent: from.indent,
        name: from.name.clone(),
        ..Default::default()
    }
}

fn copies(from: &Source) -> Print {
    Print {
        width: from.width,
        indent: from.indent,
        name: from.name.clone(),
        quote: from.quote,
        ..Default::default()
    }
}

fn writes_it_out(from: &Source) -> Print {
    Print {
        width: from.width,
        indent: from.indent,
        name: from.name.clone(),
        quote: 0,
        ..Default::default()
    }
}

fn sets_it_later(from: &Source, quote: u8) -> Print {
    let mut it = Print {
        width: from.width,
        indent: from.indent,
        name: from.name.clone(),
        ..Default::default()
    };
    it.quote = quote;
    it
}

fn finish(it: &mut Print) {
    it.quote = 1;
}

fn lends_it(from: &Source) -> Print {
    let mut it = Print {
        width: from.width,
        indent: from.indent,
        name: from.name.clone(),
        ..Default::default()
    };
    finish(&mut it);
    it
}

fn looks_at_it(from: &Source) -> Option<Print> {
    (from.quote == 0).then(|| Print {
        width: from.width,
        indent: from.indent,
        name: from.name.clone(),
        ..Default::default()
    })
}

fn copies_little(from: &Source) -> Print {
    Print {
        width: from.width,
        ..Default::default()
    }
}

#[allow(dropped_by_default, reason = "a preview has no quotes")]
fn allowed(from: &Source) -> Print {
    Print {
        width: from.width,
        indent: from.indent,
        name: from.name.clone(),
        ..Default::default()
    }
}

#[derive(Default)]
struct Start {
    width: u8,
    order: u8,
}

fn start(options: Start) -> Print {
    Print {
        width: options.width,
        ..Default::default()
    }
}

fn hands_on(options: Start) -> u8 {
    order(options)
}

fn order(options: Start) -> u8 {
    options.order
}

fn callers(n: u8) {
    start(Start { width: n, order: n });
    let mut options = Start::default();
    options.order = 2;
    start(options);
    start(Start { width: n, order: 0 });
    start(Start {
        width: n,
        ..Default::default()
    });
    hands_on(Start { width: n, order: n });
}

fn loses_two(from: &Wide) -> Narrow {
    Narrow {
        a: from.a,
        b: from.b,
        c: from.c,
        ..Default::default()
    }
}

struct Wide {
    a: u8,
    b: u8,
    c: u8,
    d: u8,
    e: u8,
}

#[derive(Default)]
struct Narrow {
    a: u8,
    b: u8,
    c: u8,
    d: u8,
    e: u8,
}

fn wide(n: u8) -> u8 {
    let it = loses_two(&Wide { a: n, b: n, c: n, d: n, e: n });
    it.a ^ it.b ^ it.c ^ it.d ^ it.e
}

fn on_another_system(from: &Source) -> Print {
    Print {
        width: from.width,
        indent: from.indent,
        name: from.name.clone(),
        #[cfg(any())]
        quote: from.quote,
        ..Default::default()
    }
}

impl Print {
    fn quoted(mut self) -> Print {
        self.quote = 1;
        self
    }

    fn reset(self) -> Print {
        Print {
            width: self.width,
            ..Default::default()
        }
    }
}

fn by_value(from: &Source) -> Print {
    Print {
        width: from.width,
        indent: from.indent,
        name: from.name.clone(),
        ..Default::default()
    }
    .quoted()
}

fn quiet_callers(n: u8, base: Start) {
    start(Start { width: n, ..base });
    let it = Print { indent: n, ..Default::default() };
    it.reset();
    let mut none = Start::default();
    none.order = 0;
    start(none);
}

fn main() {}
