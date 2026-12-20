#![allow(tested_then_unwrapped)]

pub enum Editor {
    Plain,
    Modal,
    Visual,
}

impl Editor {
    fn from_name(name: &str) -> Editor {
        if name == "modal" {
            Editor::Modal
        } else if name == "visual" {
            Editor::Visual
        } else {
            Editor::Plain
        }
    }

    fn for_level(level: u8) -> Editor {
        match level {
            0 => Editor::Plain,
            1 => Editor::Modal,
            _ => Editor::Visual,
        }
    }
}

pub fn from_text(name: &str) -> u8 {
    match Editor::from_name(name) {
        Editor::Plain => 0,
        Editor::Modal => 1,
        Editor::Visual => unreachable!(),
    }
}

// Quiet from here on.

pub fn caller_chooses() -> u8 {
    match Editor::for_level(1) {
        Editor::Plain => 0,
        Editor::Modal => 1,
        Editor::Visual => unreachable!(),
    }
}

pub fn ruled_out(name: &str) -> u8 {
    let editor = Editor::from_name(name);
    if matches!(editor, Editor::Visual) {
        return 2;
    }
    match editor {
        Editor::Plain => 0,
        Editor::Modal => 1,
        Editor::Visual => unreachable!(),
    }
}

#[allow(wildcard_over_own_enum)]
fn sorted_out(name: &str) -> Editor {
    match Editor::from_name(name) {
        Editor::Visual => Editor::Plain,
        other => other,
    }
}

fn either(name: &str) -> Result<Editor, Editor> {
    if name.is_empty() { Err(Editor::Visual) } else { Ok(Editor::Modal) }
}

pub fn never_gets_it(name: &str) -> u8 {
    match either(name).unwrap_or(sorted_out(name)) {
        Editor::Plain => 3,
        Editor::Modal => 4,
        Editor::Visual => unreachable!(),
    }
}

fn main() {}
