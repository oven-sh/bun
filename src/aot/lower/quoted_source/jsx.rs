use bun_core::strings;
use bun_sema::atom::known;
use bun_sema::hir::{
    ExprId, ExprKind, JsxId, NameKind, PropId, PropKey, is_intrinsic_jsx_name,
    jsx_expression_around,
};
use bun_sema::import_sites::{
    JsxCallee, JsxImport, JsxMode, has_static_children, is_ignored_key, is_named_key, jsx_callee,
    jsx_children,
};
use smallvec::SmallVec;

use super::{Around, Level, Printer, append_printed_string};
use crate::ir::generated::ModuleKind;
use crate::modules::SiteAnswer;

impl Printer<'_, '_, '_, '_, '_> {
    fn jsx_import_name(&mut self, import: JsxImport) {
        let JsxMode::Automatic(automatic) = self.file.compiled.jsx_mode else {
            unreachable!("only the automatic runtime is imported");
        };
        let specifier = match import {
            JsxImport::CreateElement => automatic.package_specifier,
            JsxImport::Jsx | JsxImport::Jsxs | JsxImport::JsxDev | JsxImport::Fragment => {
                automatic.runtime_specifier
            }
        };
        let modules = self.file.inputs.modules;
        let answer = modules.find_site_answer(self.file.file, import.site_kind());
        let is_commonjs = matches!(answer, Some(SiteAnswer::Module(module))
            if modules.interop(module).kind == ModuleKind::CommonJs);
        if is_commonjs {
            let name = self.file.queries.atom_bytes(specifier);
            let name = strings::after_last_char(name, b'/');
            let is_part = |byte: u8| byte.is_ascii_alphanumeric();
            let name = name
                .iter()
                .map(|&byte| if is_part(byte) { byte } else { b'_' });
            self.text.extend(name);
            self.text.push(b'.');
        }
        self.text.extend_from_slice(import.export_name());
    }

    fn jsx_callee_name(&mut self, callee: JsxCallee) {
        match callee {
            JsxCallee::Factory => {
                let factory = self.file.compiled.jsx.factory.join(&b"."[..]);
                self.text.extend_from_slice(&factory);
            }
            JsxCallee::Import(import) => self.jsx_import_name(import),
        }
    }

    fn jsx_tag(&mut self, tag: ExprId) {
        let hir = self.file.hir;
        let Some(tag) = tag.some() else {
            return match self.file.compiled.jsx_mode {
                JsxMode::Classic => {
                    let fragment = self.file.compiled.jsx.fragment.join(&b"."[..]);
                    self.text.extend_from_slice(&fragment);
                }
                JsxMode::Automatic(_) => self.jsx_import_name(JsxImport::Fragment),
            };
        };
        let intrinsic = match hir[tag].kind {
            ExprKind::String(name) => Some(name),
            ExprKind::This => Some(known::this),
            ExprKind::Ident(name) => {
                is_intrinsic_jsx_name(self.file.queries.atom_bytes(name)).then_some(name)
            }
            _ => None,
        };
        match intrinsic {
            Some(name) => append_printed_string(self.file.queries.atom_bytes(name), &mut self.text),
            None => self.expression(tag, Level::Comma, Around::default()),
        }
    }

    fn jsx_attribute_value(&mut self, attribute: PropId) {
        let hir = self.file.hir;
        let Some(value) = hir[attribute].value.some() else {
            return self.word(b"true");
        };
        match hir[value].kind {
            ExprKind::String(_) if jsx_expression_around(hir, value).is_none() => {
                let text = hir.jsx_attribute_text(value);
                append_printed_string(self.file.queries.atom_bytes(text), &mut self.text);
            }
            _ => self.expression(value, Level::Comma, Around::default()),
        }
    }

    fn jsx_attribute(&mut self, attribute: PropId) {
        let hir = self.file.hir;
        let prop = hir[attribute];
        let PropKey::Name(name) = prop.key else {
            self.few_characters(b"...");
            return self.expression(prop.value, Level::Comma, Around::default());
        };
        let is_name = self.key(self.file.queries.atom_bytes(name), NameKind::Jsx);
        let is_named_like_key = prop.value.some().is_some_and(|value| {
            let value = self.file.skip_to_written_expression(value);
            matches!(hir[value].kind, ExprKind::Ident(it) if it == name)
                && self.constant_of(value).is_none()
        });
        if !(is_name && is_named_like_key) {
            self.text.push(b':');
            self.jsx_attribute_value(attribute);
        }
    }

    fn jsx_child(&mut self, child: ExprId) {
        match self.file.hir[child].kind {
            ExprKind::JsxText(text) => {
                append_printed_string(self.file.queries.atom_bytes(text), &mut self.text)
            }
            _ => self.expression(child, Level::Comma, Around::default()),
        }
    }

    fn jsx_children_property(&mut self, jsx: JsxId) {
        let hir = self.file.hir;
        self.word(b"children:");
        let is_list = has_static_children(hir, jsx);
        if is_list {
            self.text.push(b'[');
        }
        for (index, child) in jsx_children(hir, jsx).enumerate() {
            self.comma_between(index);
            self.jsx_child(child);
        }
        if is_list {
            self.text.push(b']');
        }
    }

    pub(super) fn jsx(&mut self, jsx: JsxId) {
        let hir = self.file.hir;
        let callee = jsx_callee(hir, self.file.compiled.jsx_mode, jsx);
        let takes_children = matches!(
            callee,
            JsxCallee::Factory | JsxCallee::Import(JsxImport::CreateElement)
        );
        let is_key = |attribute: PropId| is_named_key(&hir[attribute]);
        let is_property =
            |&it: &PropId| !is_ignored_key(hir, it) && (takes_children || !is_key(it));
        let attributes: SmallVec<[PropId; 8]> = hir[jsx].attrs.iter().filter(is_property).collect();
        let has_children = jsx_children(hir, jsx).next().is_some();
        self.space_before_name();
        self.jsx_callee_name(callee);
        self.text.push(b'(');
        self.jsx_tag(hir[jsx].tag);
        let has_properties = !attributes.is_empty() || (has_children && !takes_children);
        match has_properties {
            false if callee == JsxCallee::Factory => self.few_characters(b",null"),
            false => self.few_characters(b",{}"),
            true => {
                self.few_characters(b",{");
                for (index, &attribute) in attributes.iter().enumerate() {
                    self.comma_between(index);
                    self.jsx_attribute(attribute);
                }
                if has_children && !takes_children {
                    self.comma_between(attributes.len());
                    self.jsx_children_property(jsx);
                }
                self.text.push(b'}');
            }
        }
        if takes_children {
            for child in jsx_children(hir, jsx) {
                self.text.push(b',');
                self.jsx_child(child);
            }
        } else {
            let mut keys = hir[jsx].attrs.iter().filter(|&it| is_key(it));
            let key = keys.next().filter(|&it| !is_ignored_key(hir, it));
            let is_development = callee == JsxCallee::Import(JsxImport::JsxDev);
            match key {
                Some(key) => {
                    self.text.push(b',');
                    self.jsx_attribute_value(key);
                }
                None if is_development => self.few_characters(b",undefined"),
                None => {}
            }
            if is_development {
                self.text
                    .extend_from_slice(match has_static_children(hir, jsx) {
                        true => b",true,undefined,this",
                        false => b",false,undefined,this",
                    });
            }
        }
        self.text.push(b')');
    }
}
