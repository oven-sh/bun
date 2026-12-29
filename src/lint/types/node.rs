//! `ts.Node` and `ts.SourceFile`: the syntax of any file in the program.

use super::{ModifierFlags, NodeFlags, Signature, TsSymbol, Type};
use crate::ast::{self, File, FileKind};
use crate::span::Span;
use bun_sema::check::services::{Child, FileInfo, NodeRef};
use bun_sema::node::{Node as RawNode, NodeData};
use bun_sema::program::FileId;

/// `ts.SyntaxKind`
pub use bun_sema::node::Kind as SyntaxKind;

/// `ts.Node`: a node in any file of the program, shaped like TypeScript's syntax tree.
///
/// [`TsSymbol::declarations`] yields these, and they can be anywhere: in another file, in `node_modules`, in
/// `lib.d.ts`. Rules look at such a node's kind, modifiers, name, parent and file. In the linted file,
/// [`TsNode::to_ast`] maps back to the [`ast`] handles, which expose much more.
///
/// `ts.isParameter(node)` is `node.kind() == SyntaxKind::Parameter`.
#[derive(Copy, Clone)]
pub struct TsNode<'a> {
    file: &'a File<'a>,
    raw: NodeRef,
}

impl PartialEq for TsNode<'_> {
    #[inline]
    fn eq(&self, other: &Self) -> bool {
        self.raw == other.raw
    }
}
impl Eq for TsNode<'_> {}
impl std::hash::Hash for TsNode<'_> {
    #[inline]
    fn hash<H: std::hash::Hasher>(&self, state: &mut H) {
        self.raw.hash(state);
    }
}
impl std::fmt::Debug for TsNode<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "{:?}({}:{})",
            self.kind(),
            self.raw.file.0,
            self.raw.node.0
        )
    }
}

impl<'a> TsNode<'a> {
    #[inline]
    pub(crate) fn new(file: &'a File<'a>, in_file: FileId, node: RawNode) -> Self {
        TsNode {
            file,
            raw: NodeRef {
                file: in_file,
                node,
            },
        }
    }

    #[inline]
    pub(crate) fn of(file: &'a File<'a>, raw: NodeRef) -> Self {
        TsNode { file, raw }
    }

    #[inline]
    fn some(self, node: RawNode) -> Option<Self> {
        node.is_some()
            .then(|| TsNode::new(self.file, self.raw.file, node))
    }

    #[inline]
    pub(crate) fn raw(self) -> NodeRef {
        self.raw
    }

    /// `node.kind`
    pub fn kind(self) -> SyntaxKind {
        self.file.query(|q| q.node_kind(self.raw))
    }

    /// `node.parent`. `None` for a `SourceFile`.
    pub fn parent(self) -> Option<TsNode<'a>> {
        self.some(self.file.query(|q| q.node_parent(self.raw)))
    }

    /// Its parent, grandparent and so on. The last one is the `SourceFile`.
    pub fn ancestors(self) -> impl Iterator<Item = TsNode<'a>> {
        std::iter::successors(self.parent(), |node| node.parent())
    }

    fn child(self, child: Child) -> Option<TsNode<'a>> {
        self.some(self.file.query(|q| q.node_child(self.raw, child)))
    }

    /// `node.name`, `ts.getNameOfDeclaration(node)`
    pub fn name(self) -> Option<TsNode<'a>> {
        self.child(Child::Name)
    }

    /// `node.propertyName` of a specifier or a binding element.
    pub fn property_name(self) -> Option<TsNode<'a>> {
        self.child(Child::PropertyName)
    }

    /// `node.expression`
    pub fn expression(self) -> Option<TsNode<'a>> {
        self.child(Child::Expression)
    }

    /// `node.initializer`
    pub fn initializer(self) -> Option<TsNode<'a>> {
        self.child(Child::Initializer)
    }

    /// `node.type`
    pub fn type_node(self) -> Option<TsNode<'a>> {
        self.child(Child::Type)
    }

    /// `node.constraint` of a type parameter.
    pub fn constraint(self) -> Option<TsNode<'a>> {
        self.child(Child::Constraint)
    }

    /// `node.default` of a type parameter.
    pub fn default_type(self) -> Option<TsNode<'a>> {
        self.child(Child::Default)
    }

    /// `ts.forEachChild(node, ..)`
    pub fn children(self) -> impl ExactSizeIterator<Item = TsNode<'a>> + 'a {
        let children = self.file.query(|q| q.node_children(self.raw));
        children
            .iter()
            .map(move |&node| TsNode::new(self.file, self.raw.file, node))
    }

    /// `node.text` of an identifier, a private identifier, a string or a numeric literal. Empty for any other node.
    pub fn text(self) -> &'a [u8] {
        self.file.query(|q| q.node_text(self.raw))
    }

    /// `node.getText()`. Empty in a default library file, whose text isn't retained.
    pub fn get_source_text(self) -> &'a [u8] {
        self.file.query(|q| q.node_source_text(self.raw))
    }

    /// The HIR's flags for the node. Besides the modifiers, they record tokens like `?`, `...` and `!`.
    fn hir_flags(self) -> ast::Flags {
        self.file.query(|q| q.node_hir_flags(self.raw))
    }

    /// `ts.isTypeOnlyImportOrExportDeclaration(node)`: a specifier, a clause or a namespace import or export that's
    /// marked `type` itself or is part of an `import type` or `export type`.
    pub fn is_type_only_import_or_export_declaration(self) -> bool {
        self.file.query(|q| q.is_type_only(self.raw, true))
    }

    /// `node.questionToken !== undefined` on a parameter, a property or a method.
    pub fn has_question_token(self) -> bool {
        self.hir_flags().contains(ast::Flags::OPTIONAL)
    }

    /// `node.dotDotDotToken !== undefined` on a parameter or a binding element.
    pub fn has_dot_dot_dot_token(self) -> bool {
        self.hir_flags().contains(ast::Flags::REST)
    }

    /// `node.exclamationToken !== undefined` on a variable or a property.
    pub fn has_exclamation_token(self) -> bool {
        self.hir_flags().contains(ast::Flags::DEFINITE)
    }

    /// `ts.getCombinedModifierFlags(node)`
    pub fn modifier_flags(self) -> ModifierFlags {
        self.file.query(|q| q.node_modifier_flags(self.raw))
    }

    /// `tsutils.isModifierFlagSet(node, flags)`
    pub fn has_modifier(self, flags: ModifierFlags) -> bool {
        self.modifier_flags().intersects(flags)
    }

    /// `ts.getCombinedNodeFlags(node)`
    pub fn flags(self) -> NodeFlags {
        self.file.query(|q| q.node_flags(self.raw))
    }

    /// `node.getSourceFile()`
    #[inline]
    pub fn get_source_file(self) -> SourceFile<'a> {
        SourceFile::new(self.file, self.raw.file)
    }

    /// True if it's in the linted file.
    #[inline]
    pub fn is_in_linted_file(self) -> bool {
        self.raw.file == self.file.id_in_program()
    }

    /// `[node.getStart(), node.getEnd()]`, a range in the text of **its own** file. `0..0` in a default library file,
    /// whose text isn't retained, and for some nodes that have no handle in [`ast`]: a `TemplateSpan`, a `CaseBlock`,
    /// `NamedExports`.
    pub fn span(self) -> Span {
        let (start, end) = self.file.query(|q| q.node_span(self.raw));
        Span::new(start, end)
    }

    /// `services.tsNodeToESTreeNodeMap.get(node)`. `None` if it's in another file, or if the node has no handle: a
    /// name, a `Block` that's a function body, a heritage clause.
    pub fn to_ast(self) -> Option<ast::Node<'a>> {
        if !self.is_in_linted_file() {
            return None;
        }
        let file = self.file;
        Some(match file.query(|q| q.node_data(self.raw)) {
            NodeData::File => ast::Node::File(file),
            NodeData::Expr(id) => ast::Node::Expr(ast::Expr::some(file, id)?),
            NodeData::Stmt(id) => ast::Node::Stmt(ast::Stmt::some(file, id)?),
            NodeData::Type(id) => ast::Node::Type(ast::TypeNode::some(file, id)?),
            NodeData::Pat(id) => ast::Node::Pat(ast::Pat::some(file, id)?),
            NodeData::PatProp(id) => ast::Node::PatProp(ast::PatProp::some(file, id)?),
            NodeData::PatElem(id) => ast::Node::PatElem(ast::PatElem::some(file, id)?),
            NodeData::Param(id) => ast::Node::Param(ast::Param::some(file, id)?),
            NodeData::TypeParam(id) => ast::Node::TypeParam(ast::TypeParam::some(file, id)?),
            NodeData::Member(id) => ast::Node::Member(ast::Member::some(file, id)?),
            NodeData::Prop(id) => ast::Node::Prop(ast::Prop::some(file, id)?),
            NodeData::VarDecl(id) => ast::Node::VarDecl(ast::VarDecl::some(file, id)?),
            NodeData::Case(id) => ast::Node::Case(ast::Case::some(file, id)?),
            NodeData::EnumMember(id) => ast::Node::EnumMember(ast::EnumMember::some(file, id)?),
            NodeData::ImportSpec(id) => ast::Node::ImportSpec(ast::ImportSpec::some(file, id)?),
            NodeData::ExportSpec(id) => ast::Node::ExportSpec(ast::ExportSpec::some(file, id)?),
            NodeData::TupleElem(id) => ast::Node::TupleElem(ast::TupleElem::some(file, id)?),
            NodeData::Paren(_) => return self.expression()?.to_ast(),
            NodeData::None | NodeData::Modifier(_) | NodeData::Name(_) | NodeData::Part(..) => {
                return None;
            }
        })
    }

    // ───────────────────────────── ts.TypeChecker ─────────────────────────────

    /// `checker.getTypeAtLocation(node)`
    pub fn get_type_at_location(self) -> Type<'a> {
        Type::new(self.file, self.file.query(|q| q.type_at_location(self.raw)))
    }

    /// `checker.getSymbolAtLocation(node)`
    pub fn get_symbol_at_location(self) -> Option<TsSymbol<'a>> {
        let id = self.file.query(|q| q.symbol_at_location(self.raw))?;
        Some(TsSymbol::new(self.file, id))
    }

    /// `checker.getTypeFromTypeNode(node)`
    pub fn get_type_from_type_node(self) -> Type<'a> {
        Type::new(
            self.file,
            self.file.query(|q| q.type_from_type_node(self.raw)),
        )
    }

    /// `checker.getContextFreeTypeOfExpression(node)` as a caller would get it before anything has resolved the call
    /// `node`: the call's type without a contextual type. Nothing is cached, so call it once.
    pub fn get_context_free_type_of_freshly_resolved_call(self) -> Type<'a> {
        let id = self
            .file
            .query(|q| q.context_free_type_of_freshly_resolved_call(self.raw));
        Type::new(self.file, id)
    }

    /// The type that this expression would have in a place where `contextual_type` is expected, for a fix that moves it there.
    /// Nothing is cached, so call it once. A function in it keeps its parameter types, so ask
    /// [`is_context_sensitive`](Self::is_context_sensitive) first.
    pub fn get_type_in_context(self, contextual_type: Option<Type<'a>>) -> Type<'a> {
        let expected = contextual_type.map(Type::id);
        let id = (self.file).query(|q| q.type_of_expression_in_context(self.raw, expected));
        Type::new(self.file, id)
    }

    /// `checker.isContextSensitive(node)`: the expression is, or holds, a function whose parameters get their types from
    /// the expression's place.
    pub fn is_context_sensitive(self) -> bool {
        self.file.query(|q| q.is_context_sensitive(self.raw))
    }

    /// The text of the `@deprecated` tag among `getJSDocTags(node)`. Only the node's own tags count, nothing is
    /// inherited.
    pub fn deprecation(self) -> Option<&'a [u8]> {
        self.file.query(|q| q.deprecation_of_node(self.raw))
    }

    /// `checker.getApparentTypeOfContextualType(node)`
    pub fn get_apparent_type_of_contextual_type(self) -> Option<Type<'a>> {
        let id = self
            .file
            .query(|q| q.apparent_type_of_contextual_type(self.raw))?;
        Some(Type::new(self.file, id))
    }

    /// `checker.getContextualType(node)`
    pub fn get_contextual_type(self) -> Option<Type<'a>> {
        let id = self.file.query(|q| q.contextual_type(self.raw))?;
        Some(Type::new(self.file, id))
    }

    /// `checker.getContextualTypeForArgumentAtIndex(node, index)`
    pub fn get_contextual_type_for_argument_at_index(self, index: usize) -> Option<Type<'a>> {
        let index = index as u32;
        let id = self
            .file
            .query(|q| q.contextual_type_for_argument_at_index(self.raw, index))?;
        Some(Type::new(self.file, id))
    }

    /// `checker.getResolvedSignature(node)`
    pub fn get_resolved_signature(self) -> Option<Signature<'a>> {
        let id = self.file.query(|q| q.resolved_signature(self.raw))?;
        Some(Signature::new(self.file, id))
    }

    /// `checker.getSignatureFromDeclaration(node)`
    pub fn get_signature_from_declaration(self) -> Option<Signature<'a>> {
        let id = self
            .file
            .query(|q| q.signature_from_declaration(self.raw))?;
        Some(Signature::new(self.file, id))
    }

    /// `checker.getShorthandAssignmentValueSymbol(node)`
    pub fn get_shorthand_assignment_value_symbol(self) -> Option<TsSymbol<'a>> {
        let id = self
            .file
            .query(|q| q.shorthand_assignment_value_symbol(self.raw))?;
        Some(TsSymbol::new(self.file, id))
    }
}

/// `ts.SourceFile`, and what `ts.Program` knows about it.
#[derive(Copy, Clone)]
pub struct SourceFile<'a> {
    file: &'a File<'a>,
    id: FileId,
}

impl PartialEq for SourceFile<'_> {
    #[inline]
    fn eq(&self, other: &Self) -> bool {
        self.id == other.id
    }
}
impl Eq for SourceFile<'_> {}
impl std::fmt::Debug for SourceFile<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "SourceFile({:?})", bstr::BStr::new(self.file_name()))
    }
}

impl<'a> SourceFile<'a> {
    #[inline]
    pub(crate) fn new(file: &'a File<'a>, id: FileId) -> Self {
        SourceFile { file, id }
    }

    fn info(self) -> FileInfo<'a> {
        self.file.query(|q| q.file_info(self.id))
    }

    /// The `SourceFile` as a node.
    #[inline]
    pub fn node(self) -> TsNode<'a> {
        TsNode::new(self.file, self.id, RawNode::FILE)
    }

    /// `checker.getSymbolAtLocation(sourceFile)`: the module. `None` for a script.
    pub fn symbol(self) -> Option<TsSymbol<'a>> {
        self.node().get_symbol_at_location()
    }

    /// `sourceFile.fileName`: absolute, with `/` as the separator.
    pub fn file_name(self) -> &'a [u8] {
        self.info().file_name
    }

    /// `program.isSourceFileDefaultLibrary(sourceFile)`: one of TypeScript's `lib.*.d.ts` files.
    pub fn is_default_library(self) -> bool {
        self.info().is_default_library
    }

    /// `sourceFile.isDeclarationFile`
    pub fn is_declaration_file(self) -> bool {
        self.info().kind == FileKind::Declaration
    }

    /// `program.isSourceFileFromExternalLibrary(sourceFile)`: the file was found in `node_modules`.
    pub fn is_from_external_library(self) -> bool {
        self.info().is_from_external_library
    }

    /// `program.sourceFileToPackageName.get(sourceFile.path)`: `foo` or `@scope/foo` for a file in `node_modules/foo`.
    /// For `@types/foo` it's `@types/foo`.
    pub fn package_name(self) -> Option<&'a [u8]> {
        self.info().package_name
    }

    /// True if it's the linted file.
    #[inline]
    pub fn is_linted_file(self) -> bool {
        self.id == self.file.id_in_program()
    }
}

impl TsNode<'_> {
    /// `clause.token` of a `HeritageClause`: `ExtendsKeyword` or `ImplementsKeyword`. `Unknown` for any other node.
    pub fn token(self) -> SyntaxKind {
        use bun_sema::node::Part;
        match self.file.query(|q| q.node_data(self.raw)) {
            NodeData::Part(Part::Extends, _) => SyntaxKind::ExtendsKeyword,
            NodeData::Part(Part::Implements, _) => SyntaxKind::ImplementsKeyword,
            _ => SyntaxKind::Unknown,
        }
    }
}
