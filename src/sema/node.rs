//! `*ast.Node`: a single handle type that can refer to any node of a file, whichever vector stores it, or to no node.
//!
//! HIR nodes. The vectors of [`File`] that store nodes are concatenated into one index space, so a handle is a vector's
//! base plus an index. Converting between a typed id and a handle is plain arithmetic. A tsgo node that's split over
//! two HIR nodes (`ExprKind::Fn` and its `Func`, `StmtKind::Class` and its `Class`, a method and the function that is
//! its value) has one handle: that of the HIR node that corresponds to tsgo's node, which is the statement, the member,
//! the property, the type node, or else the expression.
//!
//! Parts. A tsgo node that carries no information beyond what a HIR node already has doesn't get its own HIR node. Its
//! handle is that HIR node's handle plus, in the top bits, which [`Part`] of it this is. So `parent` goes up level by
//! level like `node.Parent`, and the extra levels take no memory.
//!
//! HIR nodes that aren't tsgo nodes: the statement that wraps the contents of a `for` statement's head, the `Pat` of an
//! omitted element, the `TupleElem` of a plain element, the `Assign` of `{ a = 1 }`, and the placeholders for the
//! specifier of `import()` and for the empty `{}` of JSX. The heritage elements a class extends after the first have no
//! `ExpressionWithTypeArguments` around them.
//! tsgo nodes that aren't represented yet, so `parent` skips them: `ParenthesizedType`, tokens.

use crate::atom::{Atom, known};
use crate::bind::{Decl, Parent};
use crate::check::spans::{
    jsx_identifier_name_end, skip_trivia, skip_trivia_back, start_of_token_before,
};
use crate::hir::*;
use crate::util::SharedSort;
use crate::util::memory::Zeroed;
use std::alloc::Global;
use std::cell::{Cell, RefCell};
use std::ops::ControlFlow;
use std::sync::atomic::{AtomicU16, Ordering};

/// `includeArrowFunctions` of `GetThisContainer`
#[derive(Copy, Clone, PartialEq, Eq)]
pub enum IncludeArrowFunctions {
    No,
    Yes,
}

/// `includeClassComputedPropertyName` of `GetThisContainer`
#[derive(Copy, Clone, PartialEq, Eq)]
pub enum IncludeClassComputedPropertyName {
    No,
    Yes,
}

macro_rules! kinds {
    ($($name:ident)*) => {
        /// `ast.Kind`
        #[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
        #[repr(u16)]
        pub enum Kind { $($name),* }

        impl Kind {
            const ALL: &[Kind] = &[$(Kind::$name),*];
        }
    };
}
kinds! {
    Unknown EndOfFile SingleLineCommentTrivia MultiLineCommentTrivia NewLineTrivia WhitespaceTrivia ConflictMarkerTrivia
    NonTextFileMarkerTrivia NumericLiteral BigIntLiteral StringLiteral JsxText JsxTextAllWhiteSpaces RegularExpressionLiteral
    NoSubstitutionTemplateLiteral TemplateHead TemplateMiddle TemplateTail OpenBraceToken CloseBraceToken OpenParenToken
    CloseParenToken OpenBracketToken CloseBracketToken DotToken DotDotDotToken SemicolonToken CommaToken QuestionDotToken
    LessThanToken LessThanSlashToken GreaterThanToken LessThanEqualsToken GreaterThanEqualsToken EqualsEqualsToken
    ExclamationEqualsToken EqualsEqualsEqualsToken ExclamationEqualsEqualsToken EqualsGreaterThanToken PlusToken MinusToken
    AsteriskToken AsteriskAsteriskToken SlashToken PercentToken PlusPlusToken MinusMinusToken LessThanLessThanToken
    GreaterThanGreaterThanToken GreaterThanGreaterThanGreaterThanToken AmpersandToken BarToken CaretToken ExclamationToken
    TildeToken AmpersandAmpersandToken BarBarToken QuestionToken ColonToken AtToken QuestionQuestionToken BacktickToken HashToken
    EqualsToken PlusEqualsToken MinusEqualsToken AsteriskEqualsToken AsteriskAsteriskEqualsToken SlashEqualsToken
    PercentEqualsToken LessThanLessThanEqualsToken GreaterThanGreaterThanEqualsToken GreaterThanGreaterThanGreaterThanEqualsToken
    AmpersandEqualsToken BarEqualsToken BarBarEqualsToken AmpersandAmpersandEqualsToken QuestionQuestionEqualsToken
    CaretEqualsToken Identifier PrivateIdentifier JSDocCommentTextToken BreakKeyword CaseKeyword CatchKeyword ClassKeyword
    ConstKeyword ContinueKeyword DebuggerKeyword DefaultKeyword DeleteKeyword DoKeyword ElseKeyword EnumKeyword ExportKeyword
    ExtendsKeyword FalseKeyword FinallyKeyword ForKeyword FunctionKeyword IfKeyword ImportKeyword InKeyword InstanceOfKeyword
    NewKeyword NullKeyword ReturnKeyword SuperKeyword SwitchKeyword ThisKeyword ThrowKeyword TrueKeyword TryKeyword TypeOfKeyword
    VarKeyword VoidKeyword WhileKeyword WithKeyword ImplementsKeyword InterfaceKeyword LetKeyword PackageKeyword PrivateKeyword
    ProtectedKeyword PublicKeyword StaticKeyword YieldKeyword AbstractKeyword AccessorKeyword AsKeyword AssertsKeyword
    AssertKeyword AnyKeyword AsyncKeyword AwaitKeyword BooleanKeyword ConstructorKeyword DeclareKeyword GetKeyword
    InferKeyword IntrinsicKeyword IsKeyword KeyOfKeyword ModuleKeyword NamespaceKeyword NeverKeyword OutKeyword ReadonlyKeyword
    RequireKeyword NumberKeyword ObjectKeyword SatisfiesKeyword SetKeyword StringKeyword SymbolKeyword TypeKeyword UndefinedKeyword
    UniqueKeyword UnknownKeyword UsingKeyword FromKeyword GlobalKeyword BigIntKeyword OverrideKeyword OfKeyword DeferKeyword
    SourceKeyword QualifiedName ComputedPropertyName TypeParameter Parameter Decorator PropertySignature PropertyDeclaration MethodSignature
    MethodDeclaration ClassStaticBlockDeclaration Constructor GetAccessor SetAccessor CallSignature ConstructSignature
    IndexSignature TypePredicate TypeReference FunctionType ConstructorType TypeQuery TypeLiteral ArrayType TupleType OptionalType
    RestType UnionType IntersectionType ConditionalType InferType ParenthesizedType ThisType TypeOperator IndexedAccessType
    MappedType LiteralType NamedTupleMember TemplateLiteralType TemplateLiteralTypeSpan ImportType ObjectBindingPattern
    ArrayBindingPattern BindingElement ArrayLiteralExpression ObjectLiteralExpression PropertyAccessExpression
    ElementAccessExpression CallExpression NewExpression TaggedTemplateExpression TypeAssertionExpression ParenthesizedExpression
    FunctionExpression ArrowFunction DeleteExpression TypeOfExpression VoidExpression AwaitExpression PrefixUnaryExpression
    PostfixUnaryExpression BinaryExpression ConditionalExpression TemplateExpression YieldExpression SpreadElement ClassExpression
    OmittedExpression ExpressionWithTypeArguments AsExpression NonNullExpression MetaProperty SyntheticExpression
    SatisfiesExpression TemplateSpan SemicolonClassElement Block EmptyStatement VariableStatement ExpressionStatement IfStatement
    DoStatement WhileStatement ForStatement ForInStatement ForOfStatement ContinueStatement BreakStatement ReturnStatement
    WithStatement SwitchStatement LabeledStatement ThrowStatement TryStatement DebuggerStatement VariableDeclaration
    VariableDeclarationList FunctionDeclaration ClassDeclaration InterfaceDeclaration TypeAliasDeclaration EnumDeclaration
    ModuleDeclaration ModuleBlock CaseBlock NamespaceExportDeclaration ImportEqualsDeclaration ImportDeclaration ImportClause
    NamespaceImport NamedImports ImportSpecifier ExportAssignment ExportDeclaration NamedExports NamespaceExport ExportSpecifier
    MissingDeclaration ExternalModuleReference JsxElement JsxSelfClosingElement JsxOpeningElement JsxClosingElement JsxFragment
    JsxOpeningFragment JsxClosingFragment JsxAttribute JsxAttributes JsxSpreadAttribute JsxExpression JsxNamespacedName CaseClause
    DefaultClause HeritageClause CatchClause ImportAttributes ImportAttribute PropertyAssignment ShorthandPropertyAssignment
    SpreadAssignment EnumMember SourceFile JSDocTypeExpression JSDocNameReference JSDocAllType JSDocNullableType
    JSDocNonNullableType JSDocOptionalType JSDocVariadicType JSDoc JSDocText JSDocTypeLiteral JSDocSignature JSDocLink
    JSDocLinkCode JSDocLinkPlain JSDocUnknownTag JSDocAugmentsTag JSDocImplementsTag JSDocDeprecatedTag JSDocPublicTag
    JSDocPrivateTag JSDocProtectedTag JSDocReadonlyTag JSDocOverrideTag JSDocCallbackTag JSDocOverloadTag JSDocParameterTag
    JSDocReturnTag JSDocThisTag JSDocTypeTag JSDocTemplateTag JSDocTypedefTag JSDocSeeTag JSDocPropertyTag JSDocThrowsTag
    JSDocSatisfiesTag JSDocImportTag SyntaxList JSTypeAliasDeclaration JSImportDeclaration NotEmittedStatement
    PartiallyEmittedExpression SyntheticReferenceExpression NotEmittedTypeElement
}

impl Kind {
    /// `IsFunctionLikeDeclaration`
    #[inline]
    pub fn is_function_like_declaration(self) -> bool {
        use Kind::*;
        matches!(
            self,
            FunctionDeclaration
                | MethodDeclaration
                | Constructor
                | GetAccessor
                | SetAccessor
                | FunctionExpression
                | ArrowFunction
        )
    }

    /// `IsIterationStatement(node, false)`
    pub fn is_iteration_statement(self) -> bool {
        use Kind::*;
        matches!(
            self,
            ForStatement | ForInStatement | ForOfStatement | DoStatement | WhileStatement
        )
    }

    /// `IsFunctionLikeKind`
    #[inline]
    pub fn is_function_like(self) -> bool {
        use Kind::*;
        self.is_function_like_declaration()
            || matches!(
                self,
                MethodSignature
                    | CallSignature
                    | JSDocSignature
                    | ConstructSignature
                    | IndexSignature
                    | FunctionType
                    | ConstructorType
            )
    }

    /// `IsTypeNodeKind`
    pub fn is_type_node(self) -> bool {
        use Kind::*;
        is_in_type_node_range(self)
            || matches!(
                self,
                AnyKeyword
                    | UnknownKeyword
                    | NumberKeyword
                    | BigIntKeyword
                    | ObjectKeyword
                    | BooleanKeyword
                    | StringKeyword
                    | SymbolKeyword
                    | VoidKeyword
                    | UndefinedKeyword
                    | NeverKeyword
                    | IntrinsicKeyword
                    | JSDocAllType
                    | JSDocNullableType
                    | JSDocNonNullableType
                    | JSDocOptionalType
                    | JSDocVariadicType
            )
    }

    /// `IsDeclarationNode`: the kinds whose nodes have a `DeclarationBase`.
    #[rustfmt::skip]
    pub fn is_declaration(self) -> bool {
        use Kind::*;
        self.is_function_like() || self.is_class_like() || matches!(self,
            VariableDeclaration | Parameter | BindingElement | MissingDeclaration | InterfaceDeclaration
            | TypeAliasDeclaration | JSTypeAliasDeclaration | EnumDeclaration | ImportDeclaration
            | JSImportDeclaration | NamespaceImport | ExportAssignment | NamespaceExportDeclaration
            | NamespaceExport | ExportSpecifier | SemicolonClassElement | ClassStaticBlockDeclaration
            | NoSubstitutionTemplateLiteral | BinaryExpression | CallExpression | ObjectLiteralExpression
            | SpreadAssignment | MappedType | TypeLiteral | NamedTupleMember | JsxAttributes | JsxAttribute
            | ModuleDeclaration | ImportEqualsDeclaration | ExportDeclaration | ImportClause
            | ImportSpecifier | TypeParameter | JSDocTypeLiteral | SourceFile | EnumMember
            | PropertySignature | PropertyDeclaration | PropertyAssignment | ShorthandPropertyAssignment)
    }

    /// `IsClassLike`
    #[inline]
    pub fn is_class_like(self) -> bool {
        matches!(self, Kind::ClassDeclaration | Kind::ClassExpression)
    }
}

/// `*ast.Node`, within one file.
#[derive(Copy, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Debug)]
pub struct Node(pub u32);

/// The number of bits of a handle that select the HIR node. The remaining bits select the part of it.
const ROW_BITS: u32 = 26;

macro_rules! parts {
    ($($(#[$doc:meta])* $name:ident = $bits:literal,)*) => {
        /// A node that is derived from the HIR node it belongs to.
        #[derive(Copy, Clone, PartialEq, Eq, Debug)]
        #[repr(u8)]
        pub enum Part { $($(#[$doc])* $name = $bits,)* }

        impl Node {
            /// Returns `None` for a HIR node.
            #[inline]
            pub fn part(self) -> Option<Part> {
                match self.0 >> ROW_BITS {
                    $($bits => Some(Part::$name),)*
                    _ => None,
                }
            }
        }
    };
}
parts! {
    /// `node.Name()` for a node whose name isn't a pattern. For an `ImportDeclaration`: the name of its `ImportClause`.
    Name = 1,
    /// `node.PropertyName()`
    PropertyName = 2,
    /// `node.Label()`
    Label = 3,
    /// The `Block` of a function-like, the `ModuleBlock`, the `CaseBlock`.
    Body = 4,
    CatchClause = 5,
    /// The `HeritageClause` with the `extends` keyword.
    Extends = 6,
    /// The `HeritageClause` with the `implements` keyword.
    Implements = 7,
    /// The `ExpressionWithTypeArguments` a class extends: `GetClassExtendsHeritageElement`.
    Base = 8,
    /// The `VariableDeclarationList`. In the head of a `for`, the statement it belongs to isn't a tsgo node.
    DeclarationList = 9,
    ImportClause = 10,
    /// `NamespaceImport`, `NamedImports`
    NamedBindings = 11,
    /// `NamespaceExport`, `NamedExports`
    ExportClause = 12,
    /// The name of a `NamespaceImport` or a `NamespaceExport`.
    BindingsName = 13,
    /// `ExternalModuleReference`
    ModuleReference = 14,
    /// `JsxOpeningElement`, `JsxOpeningFragment`
    Opening = 15,
    /// `JsxClosingElement`, `JsxClosingFragment`
    Closing = 16,
    /// `JsxAttributes`
    Attributes = 17,
    /// The `TemplateSpan` around a substitution. It belongs to the HIR node of the expression.
    Span = 18,
    /// The literal in the brackets of `["a"]` and `[0]`.
    NameLiteral = 19,
    /// `Namespace` of a `JsxNamespacedName`. It belongs to the HIR node of the tag name, or of the attribute.
    Namespace = 20,
    /// The `QualifiedName` that ends with a name, which is a `PropertyAccessExpression` in an
    /// `ExpressionWithTypeArguments`. It belongs to the HIR node of that name.
    Qualified = 21,
    /// The literal of a `LiteralType`; the `SymbolKeyword` of `unique symbol`.
    Literal = 22,
    /// The numeric literal in the `-1` of a `LiteralType`.
    Operand = 23,
    /// `TemplateHead`
    Head = 24,
    /// `TemplateMiddle`, `TemplateTail`. It belongs to the HIR node of the preceding substitution.
    Tail = 25,
    /// The `TypeReference` for `const` in `x as const` and `<const>x`.
    ConstType = 26,
    /// The `JsxExpression` around an expression. It belongs to the HIR node of the expression.
    JsxExpression = 27,
    /// `node.ModuleSpecifier()` that is a string.
    Specifier = 28,
    /// The `ImportKeyword` that's called in `import("m")`, the `AssertsKeyword` of a type predicate, or the
    /// `AwaitKeyword` of `for await`.
    Keyword = 29,
    /// `Name()` of a `JsxNamespacedName`.
    LocalName = 30,
}

impl Node {
    pub const NONE: Node = Node(u32::MAX);
    /// The `SourceFile`.
    pub const FILE: Node = Node(0);
    #[inline]
    pub fn is_none(self) -> bool {
        self.0 == u32::MAX
    }
    #[inline]
    pub fn is_some(self) -> bool {
        self.0 != u32::MAX
    }
    /// `None` for `NONE`.
    #[inline]
    pub fn some(self) -> Option<Node> {
        self.is_some().then_some(self)
    }
    /// Returns the HIR node that this is, or is a part of.
    #[inline]
    pub fn row(self) -> Node {
        Node(self.0 & ((1 << ROW_BITS) - 1))
    }
    /// Returns the given part of this HIR node.
    #[inline]
    pub fn with(self, part: Part) -> Node {
        if self.is_none() {
            return Node::NONE;
        }
        Node(self.row().0 | (part as u32) << ROW_BITS)
    }
    #[inline]
    fn idx(self) -> usize {
        self.0 as usize
    }
}

macro_rules! node_vectors {
    ($($index:literal $field:ident $id:ident $variant:ident;)*) => {
        /// What a [`Node`] refers to.
        #[derive(Copy, Clone, PartialEq, Eq, Debug)]
        pub enum NodeData {
            /// `nil`
            None,
            File,
            $($variant($id),)*
            /// The given part of the given HIR node.
            Part(Part, Node),
        }

        /// The number of vectors that hold nodes.
        const VECTORS: usize = [$($index),*].len();

        /// The first handle of the HIR nodes of each vector, and the end of the last vector.
        #[derive(Copy, Clone, Default, Debug)]
        pub struct NodeBases([u32; VECTORS + 1]);

        impl<S: Storage> FileIn<S> {
            /// True if every node fits in a handle and every id fits in `ROW_BITS` bits.
            pub fn has_room_for_handles(&self) -> bool {
                let rows = 1 $(+ self.$field.len())*;
                rows + self.fns.len() + self.classes.len() + self.modules.len() < 1 << ROW_BITS
            }
        }

        impl File<'_> {
            fn node_bases(&self) -> NodeBases {
                assert!(self.has_room_for_handles());
                let mut bases = [1u32; VECTORS + 1];
                $(bases[$index + 1] = bases[$index] + self.$field.len() as u32;)*
                NodeBases(bases)
            }

            #[inline]
            pub fn data(&self, node: Node) -> NodeData {
                let bases = &self.bases.0;
                // Most queried nodes are expressions or statements.
                if node.0.wrapping_sub(bases[0]) < bases[1] - bases[0] {
                    return NodeData::Expr(ExprId(node.0 - bases[0]));
                }
                if node.0.wrapping_sub(bases[1]) < bases[2] - bases[1] {
                    return NodeData::Stmt(StmtId(node.0 - bases[1]));
                }
                self.data_slow(node)
            }

            /// Passes the children of every HIR node to `v`, vector by vector, so that each loop is specialized to the
            /// match arm of its own kind. `current_node` is set to the node whose children are being passed. `open` is
            /// where `v` collects the parts that have children.
            fn children_of_all_rows<V: FnMut(Node) -> bool>(
                &self,
                v: &mut Children<'_, '_, true, V>,
                current_node: &Cell<Node>,
                open: &OpenParts,
            ) {
                let bases = &self.bases.0;
                $(for i in 0..self.$field.len() as u32 {
                    let (data, node) = (NodeData::$variant($id(i)), Node(bases[$index] + i));
                    if self.may_have_child_rows(data, node) {
                        current_node.set(node);
                        v.children(data, node);
                        v.children_of_parts(current_node, open);
                    }
                })*
                current_node.set(Node::FILE);
                v.children(NodeData::File, Node::FILE);
                v.children_of_parts(current_node, open);
            }

            fn data_slow(&self, node: Node) -> NodeData {
                let bases = &self.bases.0;
                if node == Node::FILE {
                    return NodeData::File;
                }
                if let Some(part) = node.part() {
                    return NodeData::Part(part, node.row());
                }
                let after = bases.binary_search_by(|&base| match base <= node.0 {
                    true => std::cmp::Ordering::Less,
                    false => std::cmp::Ordering::Greater,
                });
                let vector = after.unwrap_or_else(|after| after) - 1;
                let index = node.0 - bases[vector];
                match vector {
                    $($index => NodeData::$variant($id(index)),)*
                    _ => NodeData::None,
                }
            }
        }

        $(impl Row for $id {
            #[inline]
            fn row(self, file: &File) -> Node {
                if self.is_none() { Node::NONE } else { Node(file.bases.0[$index] + self.0) }
            }
        })*
    };
}

/// The handle of the HIR node itself, which not every HIR node uses as its node handle.
trait Row: Copy {
    fn row(self, file: &File) -> Node;
}

node_vectors! {
    0 exprs ExprId Expr;
    1 stmts StmtId Stmt;
    2 types TypeNodeId Type;
    3 pats PatId Pat;
    4 pat_props PatPropId PatProp;
    5 pat_elems PatElemId PatElem;
    6 params ParamId Param;
    7 type_params TypeParamId TypeParam;
    8 members MemberId Member;
    9 props PropId Prop;
    10 var_decls VarDeclId VarDecl;
    11 cases CaseId Case;
    12 enum_members EnumMemberId EnumMember;
    13 import_specs ImportSpecId ImportSpec;
    14 export_specs ExportSpecId ExportSpec;
    15 tuple_elems TupleElemId TupleElem;
    16 modifiers ModifierId Modifier;
    17 names NameId Name;
    18 parens ParenId Paren;
}

/// `node.Parent` for every node of a file.
pub struct Parents {
    /// Indexed by HIR node, so a lookup is one load.
    rows: Box<[Node]>,
    /// The parents of the `TemplateSpan` and the `JsxExpression` around an expression and of the `QualifiedName` that
    /// ends with a name. Those wrappers are themselves the entry in `rows` for that expression or name. Sorted.
    wrapper_parents: Box<[(Node, Node)]>,
}

/// The node of every function and of every class of a file.
pub struct Owners {
    fns: Box<[Node]>,
    classes: Box<[Node]>,
}

/// A typed id that is, or belongs to, a node.
pub trait ToNode: Copy {
    fn to_node(self, file: &File) -> Node;
    /// Returns the node that represents it in its parent. For an expression, that includes its enclosing parentheses.
    #[inline]
    fn to_child(self, file: &File) -> Node {
        self.to_node(file)
    }
    #[inline]
    fn to_node_inline(self, file: &File) -> Node {
        self.to_node(file)
    }
}

macro_rules! rows_are_nodes {
    ($($id:ident)*) => {
        $(impl ToNode for $id {
            #[inline]
            fn to_node(self, file: &File) -> Node {
                self.row(file)
            }
        })*
    };
}
rows_are_nodes! {
    StmtId TypeNodeId PatId PatPropId PatElemId ParamId TypeParamId MemberId PropId VarDeclId CaseId EnumMemberId ImportSpecId
    ExportSpecId ModifierId NameId
}

impl ToNode for Span<NameId> {
    /// `EntityName`: the single name, or the `QualifiedName` that ends with the last name.
    fn to_node(self, file: &File) -> Node {
        match self.iter().next_back() {
            Some(last) if self.len() > 1 => last.row(file).with(Part::Qualified),
            Some(only) => only.row(file),
            None => Node::NONE,
        }
    }
}

impl ToNode for TupleElemId {
    /// An element without a name, `?` or `...` is represented by its type.
    fn to_node(self, file: &File) -> Node {
        match file.tuple_elems.get(self.idx()) {
            Some(element) if element.name.is_none() && element.form == TupleElemForm::Required => {
                element.ty.row(file)
            }
            Some(_) => self.row(file),
            None => Node::NONE,
        }
    }
}

impl ToNode for Node {
    #[inline]
    fn to_node(self, _: &File) -> Node {
        self
    }
}

impl ToNode for ExprId {
    fn to_node(self, file: &File) -> Node {
        self.to_node_inline(file)
    }

    #[inline]
    fn to_node_inline(self, file: &File) -> Node {
        match file.exprs.get(self.idx()).map(|e| e.kind) {
            Some(ExprKind::Fn(f)) => node_of_function(file, f),
            Some(_) => self.row(file),
            None => Node::NONE,
        }
    }

    fn to_child(self, file: &File) -> Node {
        // The outermost parentheses around it come last.
        let after = file.parens.partition_point(|p| p.0.0 <= self.0);
        match after.checked_sub(1) {
            Some(last) if file.parens[last].0 == self => ParenId(last as u32).row(file),
            _ => self.to_node(file),
        }
    }
}

impl ToNode for FnId {
    #[inline]
    fn to_node(self, file: &File) -> Node {
        let function = file.owners().fns.get(self.idx());
        function.copied().unwrap_or(Node::NONE)
    }
}

#[inline(never)]
fn node_of_function(file: &File, f: FnId) -> Node {
    f.to_node(file)
}

impl ToNode for ClassId {
    #[inline]
    fn to_node(self, file: &File) -> Node {
        let class = file.owners().classes.get(self.idx());
        class.copied().unwrap_or(Node::NONE)
    }
}

macro_rules! statements_are_nodes {
    ($($id:ident $field:ident)*) => {
        $(impl ToNode for $id {
            #[inline]
            fn to_node(self, file: &File) -> Node {
                file.$field.get(self.idx()).map_or(Node::NONE, |it| it.stmt.row(file))
            }
        })*
    };
}
statements_are_nodes! {
    InterfaceId interfaces AliasId aliases EnumId enums ModuleId modules ImportEqualsId import_equals ImportId imports
    ExportId exports
}

impl ToNode for Decl {
    /// One of `symbol.Declarations`.
    fn to_node(self, file: &File) -> Node {
        match self {
            // The `VariableDeclaration`, `Parameter` or `BindingElement` it is the name of.
            Decl::Var(name) | Decl::Param(name) | Decl::Require(name) => {
                file.parent(file.node(name))
            }
            Decl::Fn(f) => file.node(f),
            Decl::Class(c) => file.node(c),
            Decl::Interface(i) => file.node(i),
            Decl::Alias(a) => file.node(a),
            Decl::Enum(e) => file.node(e),
            Decl::EnumMember(m) => file.node(m),
            Decl::Module(m) => file.node(m),
            Decl::TypeParam(p) => file.node(p),
            Decl::ImportDefault(i) => file.node(i).with(Part::ImportClause),
            Decl::ImportNamespace(i) => file.node(i).with(Part::NamedBindings),
            Decl::ImportSpec(s) => file.node(s),
            Decl::ImportEquals(i) => file.node(i),
            Decl::ExportSpec(s) => file.node(s),
            Decl::ExportStarAs(s) => file.node(s).with(Part::ExportClause),
            Decl::ExportExpr(s) | Decl::UmdGlobal(s) => file.node(s),
            Decl::File | Decl::CommonJsVariable => Node::FILE,
            Decl::ModuleExports(e)
            | Decl::ExportsProperty(e)
            | Decl::Expando(e)
            | Decl::ObjectLiteral(e)
            | Decl::ThisProperty(e) => file.node(e),
            Decl::Member(m) => file.node(m),
            Decl::ParameterProperty(p) => file.node(p),
            Decl::Property(p) => file.node(p),
            Decl::TypeLiteral(t) => file.node(t),
        }
    }
}

impl ToNode for Parent {
    /// Returns the node that directly contains an expression or statement whose `Parent` this is. For callers that
    /// still have a `Parent`.
    fn to_node(self, file: &File) -> Node {
        match self {
            Parent::None => Node::NONE,
            Parent::Expr(e) => file.node(e),
            Parent::Stmt(s) => file.node(s),
            Parent::VarInit(d) => file.node(d),
            Parent::ParamDefault(p) | Parent::ParamDecorator(p) => file.node(p),
            Parent::PatPropDefault(p) => file.node(p),
            Parent::PatElemDefault(e) => file.node(e),
            Parent::Prop(p) => file.node(p),
            Parent::PropKey(p) | Parent::MethodKey(p) => file.node(p).with(Part::Name),
            Parent::PatKey(p) => file.node(p).with(Part::PropertyName),
            Parent::MemberKey(m) => file.node(m).with(Part::Name),
            Parent::MemberInit(m) | Parent::MemberDecorator(m) => file.node(m),
            Parent::FnBody(f) => file.node(f),
            Parent::EnumInit(m) => file.node(m),
            Parent::Case(c) => file.node(c),
            Parent::ClassExtends(c) | Parent::ClassDecorator(c) => file.node(c),
            Parent::Module(m) => file.node(m),
            Parent::File => Node::FILE,
        }
    }
}

/// `Visitor`, and the file that the ids passed to it belong to. `FOR_PARENTS`: false if a parenthesized expression is
/// visited as its `ParenthesizedExpression`, which requires a search, and a name without child rows is visited too.
struct Children<'a, 's, const FOR_PARENTS: bool, V: FnMut(Node) -> bool + ?Sized> {
    file: &'a File<'s>,
    visit: &'a mut V,
}

/// The kind of a member. `is_in_class` is called where that decides it.
pub(crate) fn kind_of_member(kind: MemberKind, is_in_class: impl Fn() -> bool) -> Kind {
    match kind {
        MemberKind::Property if is_in_class() => Kind::PropertyDeclaration,
        MemberKind::Property => Kind::PropertySignature,
        MemberKind::Method if is_in_class() => Kind::MethodDeclaration,
        MemberKind::Method => Kind::MethodSignature,
        MemberKind::Getter => Kind::GetAccessor,
        MemberKind::Setter => Kind::SetAccessor,
        MemberKind::Constructor => Kind::Constructor,
        MemberKind::CallSignature => Kind::CallSignature,
        MemberKind::ConstructSignature => Kind::ConstructSignature,
        MemberKind::IndexSignature => Kind::IndexSignature,
        MemberKind::StaticBlock => Kind::ClassStaticBlockDeclaration,
    }
}

struct OpenParts {
    top: Cell<Node>,
    below: RefCell<Vec<Node>>,
    count_below: Cell<usize>,
}

impl Default for OpenParts {
    fn default() -> Self {
        OpenParts {
            top: Cell::new(Node::NONE),
            below: RefCell::default(),
            count_below: Cell::new(0),
        }
    }
}

impl OpenParts {
    #[inline]
    fn push(&self, part: Node) {
        let covered = self.top.replace(part);
        if covered.is_some() {
            self.push_below(covered);
        }
    }

    #[cold]
    #[inline(never)]
    fn push_below(&self, part: Node) {
        self.below.borrow_mut().push(part);
        self.count_below.set(self.count_below.get() + 1);
    }

    #[inline]
    fn pop(&self) -> Option<Node> {
        let top = self.top.get();
        if top.is_none() {
            return None;
        }
        self.top.set(match self.count_below.get() {
            0 => Node::NONE,
            _ => self.pop_below(),
        });
        Some(top)
    }

    #[cold]
    #[inline(never)]
    fn pop_below(&self) -> Node {
        self.count_below.set(self.count_below.get() - 1);
        self.below.borrow_mut().pop().unwrap_or(Node::NONE)
    }
}

impl<const FOR_PARENTS: bool, V: FnMut(Node) -> bool + ?Sized> Children<'_, '_, FOR_PARENTS, V> {
    /// `node.ForEachChild`. `data` is what `node` refers to. A caller that knows it statically gets specialized to that
    /// one match arm.
    #[inline(always)]
    fn children(&mut self, data: NodeData, node: Node) -> bool {
        let file = self.file;
        match data {
            NodeData::None => false,
            NodeData::File => self.list(file.body),
            NodeData::Part(part, row) => self.part_of(part, row),
            NodeData::Expr(e) => self.expr(e, node),
            NodeData::Stmt(s) => {
                !file.modifiers_of_stmts.is_empty() && self.span(file.stmt_modifiers(s))
                    || self.stmt(s, node)
            }
            NodeData::Type(t) => self.ty(t, node),
            NodeData::Pat(p) => match file[p].kind {
                PatKind::Missing | PatKind::Ident(_) => false,
                PatKind::Object(properties) => self.span(properties),
                PatKind::Array(elements) => self.span(elements),
            },
            NodeData::PatProp(p) => {
                self.one(file.property_name(node))
                    || self.one(file[p].value)
                    || self.one(file[p].default)
            }
            NodeData::PatElem(e) if matches!(file[file[e].pat].kind, PatKind::Missing) => false,
            NodeData::PatElem(e) => self.one(file[e].pat) || self.one(file[e].default),
            NodeData::Param(p) => {
                let parameter = &file[p];
                self.span(file.param_modifiers(p))
                    || self.one(parameter.pat)
                    || self.one(parameter.ty)
                    || self.one(parameter.default)
            }
            NodeData::TypeParam(p) => {
                self.span(file[p].modifiers)
                    || self.one(node.with(Part::Name))
                    || self.one(file[p].constraint)
                    || self.one(file[p].default)
            }
            NodeData::Member(m) => {
                let member = &file[m];
                let visits_name = !FOR_PARENTS || matches!(member.key, PropKey::Computed(_));
                self.span(member.modifiers)
                    || visits_name && self.one(file.name_of_member(m, node))
                    || member.func.is_some() && self.function(member.func, node)
                    // For an accessor and an index signature it duplicates the function's return type.
                    || member.func.is_none() && self.one(member.ty)
                    || self.one(member.init)
            }
            NodeData::Prop(p) => {
                let (property, method) = (&file[p], file.method_of(p));
                let value = file.exprs.get(property.value.idx()).map(|e| e.kind);
                let visits_name = !FOR_PARENTS
                    || property.kind == PropKind::Shorthand
                    || matches!(property.key, PropKey::Computed(_));
                !file.modifiers_of_props.is_empty() && self.span(file.prop_modifiers(p))
                    || visits_name && self.one(file.name_of_prop(p, node))
                    || self.one(file.jsdoc_type(JsDocTypeOwner::Prop(p)))
                    || match (property.kind, value) {
                        _ if method.is_some() => self.function(method, node),
                        (PropKind::Shorthand, Some(ExprKind::Assign { value, .. })) => {
                            self.one(value)
                        }
                        (PropKind::Shorthand, _) => false,
                        (PropKind::Init, _) if property.name_kind == NameKind::Jsx => {
                            self.jsx_child(property.value)
                        }
                        _ => self.one(property.value),
                    }
            }
            NodeData::VarDecl(d) => {
                let declaration = &file[d];
                self.one(declaration.pat) || self.one(declaration.ty) || self.one(declaration.init)
            }
            NodeData::Case(c) => self.one(file[c].test) || self.list(file[c].body),
            NodeData::EnumMember(m) => self.one(node.with(Part::Name)) || self.one(file[m].init),
            NodeData::ImportSpec(_) | NodeData::ExportSpec(_) => {
                self.one(file.property_name(node)) || self.one(node.with(Part::Name))
            }
            NodeData::TupleElem(e) => self.one(file.name(node)) || self.one(file[e].ty),
            NodeData::Modifier(m) => {
                matches!(file[m].kind, ModifierKind::Decorator(e) if self.one(e))
            }
            NodeData::Name(_) => false,
            NodeData::Paren(_) => (self.visit)(file.expression(node)),
        }
    }

    /// `children` for the parts in `open`, and for the parts in those.
    #[inline]
    fn children_of_parts(&mut self, current_node: &Cell<Node>, open: &OpenParts) {
        while let Some(part) = open.pop() {
            current_node.set(part);
            if let Some(which) = part.part() {
                self.part_of(which, part.row());
            }
        }
    }

    /// `visit`
    fn one(&mut self, id: impl ToNode) -> bool {
        let node = if FOR_PARENTS {
            id.to_node_inline(self.file)
        } else {
            id.to_child(self.file)
        };
        node.is_some() && (self.visit)(node)
    }

    /// `visit` for a part that only exists if `exists`.
    fn part(&mut self, of: Node, part: Part, exists: bool) -> bool {
        exists && (self.visit)(of.with(part))
    }

    /// `visitNodeList`
    fn list<T: ToNode + From<u32>>(&mut self, list: IdList<T>) -> bool {
        let file = self.file;
        for id in file.ids(list) {
            if self.one(id) {
                return true;
            }
        }
        false
    }

    /// `visitNodeList`
    fn span<T: ToNode + From<u32>>(&mut self, span: Span<T>) -> bool {
        for id in span.iter() {
            if self.one(id) {
                return true;
            }
        }
        false
    }

    /// `visitNodeList` for expressions or types that are each wrapped in `part`.
    fn wrapped<T: Row + From<u32>>(&mut self, list: IdList<T>, part: Part) -> bool {
        let file = self.file;
        for e in file.ids(list) {
            if self.one(e.row(file).with(part)) {
                return true;
            }
        }
        false
    }

    /// Visits a JSX element's child or an attribute's initializer. Text, a string and an element are visited as
    /// themselves. Anything else is wrapped in a `JsxExpression`.
    fn jsx_child(&mut self, e: ExprId) -> bool {
        match self.file.exprs.get(e.idx()).map(|e| e.kind) {
            None => false,
            Some(ExprKind::Jsx(_) | ExprKind::JsxText(_)) => self.one(e),
            Some(ExprKind::String(_)) if jsx_expression_around(self.file, e).is_none() => {
                self.one(e)
            }
            Some(_) => self.one(e.row(self.file).with(Part::JsxExpression)),
        }
    }

    /// Visits the expression that the declaration `s` has in place of a string module specifier, and its
    /// `ImportAttributes`. Few files have either.
    fn after_from(&mut self, s: StmtId) -> bool {
        let file = self.file;
        let (start, end) = (file[s].start, file[s].loc.end);
        // A missing one is positioned at the next token.
        let mut specifiers = file.specifier_expressions.iter();
        specifiers
            .any(|&e| (start + 1..=file.token_after(end)).contains(&file[e].pos) && self.one(e))
            || self.import_attributes(start, end)
    }

    /// Visits the `ImportAttributes` of the node that spans `start` to `end`: the first ones inside that span.
    fn import_attributes(&mut self, start: u32, end: u32) -> bool {
        let mut all = self.file.import_attributes.iter();
        all.find(|of| (start..end).contains(&of.0))
            .is_some_and(|of| self.one(of.1))
    }

    /// Visits the contents of a `for` statement's head, which have no enclosing statement node.
    fn for_initializer(&mut self, init: StmtId) -> bool {
        match self.file.stmts.get(init.idx()).map(|s| s.kind) {
            Some(StmtKind::Expr(e)) => self.one(e),
            Some(StmtKind::Var(_)) => self.one(init.row(self.file).with(Part::DeclarationList)),
            _ => self.one(init),
        }
    }

    /// Visits the children of the function-like `node` after its name.
    fn function(&mut self, f: FnId, node: Node) -> bool {
        let func = &self.file[f];
        self.span(func.type_params)
            || self.one(func.this_param)
            || self.span(func.params)
            || self.one(func.ret)
            || self.one(self.file.jsdoc_type(JsDocTypeOwner::Fn(f)))
            || self.one(self.file.jsdoc_type(JsDocTypeOwner::Arguments(f)))
            || match func.body {
                FnBody::None => false,
                FnBody::Block(_) => self.one(node.with(Part::Body)),
                FnBody::Expr(e) => self.one(e),
            }
    }

    /// Visits the children of the class `node` after its modifiers.
    fn class(&mut self, c: ClassId, node: Node) -> bool {
        let class = &self.file[c];
        let extends = class.extends.is_some() || !class.other_extends.is_empty();
        let implements = !class.implements.is_empty() || !class.other_implements.is_empty();
        !FOR_PARENTS && self.one(self.file.name(node))
            || self.span(class.type_params)
            || self.part(node, Part::Extends, extends)
            || self.part(node, Part::Implements, implements)
            || self.span(class.members)
    }

    fn call(&mut self, c: CallId) -> bool {
        let call = &self.file[c];
        self.one(call.callee)
            || !call.type_args.is_empty() && self.list(self.file.list_at(call.type_args))
            || self.list(call.args)
    }

    fn expr(&mut self, e: ExprId, node: Node) -> bool {
        let file = self.file;
        match file.checked_kind(e) {
            ExprKind::Missing
            | ExprKind::Ident(_)
            | ExprKind::PrivateIdentifier(_)
            | ExprKind::This
            | ExprKind::Super
            | ExprKind::Null
            | ExprKind::True
            | ExprKind::False
            | ExprKind::Number(_)
            | ExprKind::BigInt(_)
            | ExprKind::Regex { .. }
            | ExprKind::Decimal(_)
            | ExprKind::JsxText(_) => false,
            ExprKind::String(_) => {
                file.is_namespaced_tag_name(e)
                    && (self.one(node.with(Part::Namespace))
                        || self.one(node.with(Part::LocalName)))
            }
            ExprKind::ImportMeta | ExprKind::NewTarget(_) => self.one(node.with(Part::Name)),
            ExprKind::Template { exprs, .. } if exprs.is_empty() => false,
            ExprKind::Template { exprs, .. } => {
                self.one(node.with(Part::Head)) || self.wrapped(exprs, Part::Span)
            }
            ExprKind::TaggedTemplate(c) => {
                let call = &file[c];
                self.one(call.callee)
                    || self.list(file.list_at(call.type_args))
                    || self.one(file.template_of(c))
            }
            ExprKind::Array(elements) => self.list(elements),
            ExprKind::Object(properties) => self.span(properties),
            ExprKind::Fn(f) => !FOR_PARENTS && self.one(file.name(node)) || self.function(f, node),
            ExprKind::Class(c) => self.span(file[c].modifiers) || self.class(c, node),
            ExprKind::Dot { obj, .. } => {
                !file.is_import_keyword(obj) && self.one(obj)
                    || !FOR_PARENTS && self.one(node.with(Part::Name))
            }
            ExprKind::Index { obj, index, .. } => self.one(obj) || self.one(index),
            ExprKind::Call(c) | ExprKind::New(c) => self.call(c),
            ExprKind::Unary { operand, .. } => self.one(operand),
            ExprKind::Binary { left, right, .. } => self.one(left) || self.one(right),
            ExprKind::Assign { target, value, .. } => {
                self.one(target)
                    || self.one(file.jsdoc_type(JsDocTypeOwner::Assign(e)))
                    || self.one(value)
            }
            ExprKind::Cond { test, branches } => {
                let Branches { yes, no } = self.file.branches(branches);
                self.one(test) || self.one(yes) || self.one(no)
            }
            ExprKind::Spread(e) | ExprKind::Await(e) | ExprKind::NonNull(e) => self.one(e),
            // `<const>e` has its type first.
            ExprKind::AsConst(operand) if file.is_type_assertion(e, operand) => {
                self.one(node.with(Part::ConstType)) || self.one(operand)
            }
            ExprKind::AsConst(operand) => {
                let is_in_source = file.start_of_part(Part::ConstType, node) != 0;
                self.one(operand) || self.part(node, Part::ConstType, is_in_source)
            }
            ExprKind::Yield { value, .. } => self.one(value),
            // `<T>e` has its type first.
            ExprKind::As { expr, ty } if file[ty].pos < file[expr].pos => {
                self.one(ty) || self.one(expr)
            }
            ExprKind::As { expr, ty } | ExprKind::Satisfies { expr, ty } => {
                self.one(expr) || self.one(ty)
            }
            ExprKind::Instantiation { expr, type_args } => {
                self.one(expr) || self.list(self.file.list_at(type_args))
            }
            ExprKind::Jsx(j) if file.is_self_closing(j) => {
                self.one(file[j].tag)
                    || self.list(file[j].type_args)
                    || self.one(node.with(Part::Attributes))
            }
            ExprKind::Jsx(j) => {
                self.one(node.with(Part::Opening))
                    || file
                        .ids(file[j].children)
                        .any(|child| self.jsx_child(child))
                    || self.one(node.with(Part::Closing))
            }
            ExprKind::ImportCall { args, .. } => {
                self.one(node.with(Part::Keyword))
                    || self.list(file.type_args_of_import_call(args))
                    // `import()`: the placeholder for the specifier isn't a node.
                    || (file.ids(args))
                        .any(|arg| !matches!(file[arg].kind, ExprKind::Missing) && self.one(arg))
            }
        }
    }

    fn stmt(&mut self, s: StmtId, node: Node) -> bool {
        let file = self.file;
        match file[s].kind {
            StmtKind::Empty | StmtKind::Debugger => false,
            StmtKind::Break(label) | StmtKind::Continue(label) => {
                self.part(node, Part::Label, label.is_some())
            }
            StmtKind::Expr(e)
            | StmtKind::Directive { expr: e, .. }
            | StmtKind::Return(e)
            | StmtKind::Throw(e) => self.one(e),
            StmtKind::ExportDefault(e) | StmtKind::ExportAssign(e) => {
                self.one(file.jsdoc_type(JsDocTypeOwner::Export(s))) || self.one(e)
            }
            StmtKind::Var(_) => self.one(node.with(Part::DeclarationList)),
            StmtKind::Fn(f) => !FOR_PARENTS && self.one(file.name(node)) || self.function(f, node),
            StmtKind::Class(c) => self.class(c, node),
            StmtKind::Interface(i) => {
                let interface = &file[i];
                let extends = !interface.extends.is_empty() || !interface.other_heritage.is_empty();
                !FOR_PARENTS && self.one(node.with(Part::Name))
                    || self.span(interface.type_params)
                    || self.part(node, Part::Extends, extends)
                    || self.span(interface.members)
            }
            StmtKind::TypeAlias(a) => {
                !FOR_PARENTS && self.one(node.with(Part::Name))
                    || self.span(file[a].type_params)
                    || self.one(file[a].ty)
            }
            StmtKind::Enum(e) => self.one(node.with(Part::Name)) || self.span(file[e].members),
            StmtKind::Module(m) => {
                self.one(node.with(Part::Name))
                    || self.one(file[m].attributes)
                    || match file.nested_namespace(m) {
                        Some(nested) => self.one(nested),
                        None => self.part(node, Part::Body, file[m].has_body),
                    }
            }
            StmtKind::If { test, yes, no } => self.one(test) || self.one(yes) || self.one(no),
            StmtKind::For {
                init,
                test,
                update,
                body,
            } => self.for_initializer(init) || self.one(test) || self.one(update) || self.one(body),
            StmtKind::ForOf { is_await: true, .. } if self.one(node.with(Part::Keyword)) => true,
            StmtKind::ForIn { left, expr, body }
            | StmtKind::ForOf {
                left, expr, body, ..
            } => self.for_initializer(left) || self.one(expr) || self.one(body),
            StmtKind::While { test, body } => self.one(test) || self.one(body),
            StmtKind::DoWhile { body, test } => self.one(body) || self.one(test),
            StmtKind::With { object, body } => self.one(object) || self.one(body),
            StmtKind::Block(statements) => self.list(statements),
            StmtKind::Switch { expr, .. } => self.one(expr) || self.one(node.with(Part::Body)),
            StmtKind::Try {
                block,
                handler,
                finalizer,
                ..
            } => {
                self.one(block)
                    || self.part(node, Part::CatchClause, handler.is_some())
                    || self.one(finalizer)
            }
            StmtKind::Labeled { body, .. } => self.one(node.with(Part::Label)) || self.one(body),
            StmtKind::Import(i) => {
                let import = &file[i];
                // `import {} from "m"` has one too.
                let has_clause = import.default.is_some()
                    || import.namespace.is_some()
                    || !import.named.is_empty()
                    || import.clause_end > import.clause_start;
                self.part(node, Part::ImportClause, has_clause)
                    || self.part(node, Part::Specifier, import.spec.is_some())
                    || self.after_from(s)
            }
            StmtKind::ImportEquals(i) => {
                self.one(node.with(Part::Name))
                    || match file[i].target {
                        ImportEqualsTarget::Require(_) => {
                            self.one(node.with(Part::ModuleReference))
                        }
                        ImportEqualsTarget::Entity(name) => self.one(name),
                    }
            }
            StmtKind::ExportNamed(x) => {
                self.one(node.with(Part::ExportClause))
                    || self.part(node, Part::Specifier, file[x].spec.is_some())
                    || self.after_from(s)
            }
            StmtKind::ExportStar { alias, spec, .. } => {
                self.part(node, Part::ExportClause, alias.is_some())
                    || self.part(node, Part::Specifier, spec.is_some())
                    || self.after_from(s)
            }
            StmtKind::ExportAsNamespace(_) => self.one(node.with(Part::Name)),
        }
    }

    fn ty(&mut self, t: TypeNodeId, node: Node) -> bool {
        let file = self.file;
        match file[t].kind {
            TypeNodeKind::Keyword(Keyword::Null)
            | TypeNodeKind::StringLit(_)
            | TypeNodeKind::NumberLit(_)
            | TypeNodeKind::BigIntLit { .. }
            | TypeNodeKind::BoolLit(_)
            | TypeNodeKind::UniqueSymbol => self.one(node.with(Part::Literal)),
            TypeNodeKind::Error | TypeNodeKind::Keyword(_) => false,
            TypeNodeKind::Template { types, .. } if types.is_empty() => {
                self.one(node.with(Part::Literal))
            }
            TypeNodeKind::Template { types, .. } => {
                self.one(node.with(Part::Head)) || self.wrapped(types, Part::Span)
            }
            TypeNodeKind::Heritage { expr, args } => self.one(expr) || self.list(args),
            TypeNodeKind::Import { name, args, .. } => {
                self.one(file.attributes_of_import_type(t).unwrap_or(ExprId::NONE))
                    || self.one(name)
                    || self.list(args)
            }
            TypeNodeKind::Ref { name, args } => self.one(name) || self.list(args),
            TypeNodeKind::Union(types) | TypeNodeKind::Intersection(types) => self.list(types),
            TypeNodeKind::Array(t)
            | TypeNodeKind::Keyof(t)
            | TypeNodeKind::Readonly(t)
            | TypeNodeKind::Unique(t)
            | TypeNodeKind::JSDoc { ty: t, .. } => self.one(t),
            TypeNodeKind::Tuple(elements) => self.span(elements),
            TypeNodeKind::Fn(f) => self.function(f, node),
            TypeNodeKind::Object(members) => self.span(members),
            TypeNodeKind::Cond {
                check,
                extends,
                yes,
                no,
            } => self.one(check) || self.one(extends) || self.one(yes) || self.one(no),
            TypeNodeKind::Infer(parameter) => self.one(parameter),
            TypeNodeKind::Mapped(m) => {
                let mapped = &file[m];
                self.one(mapped.param)
                    || self.one(mapped.name_ty)
                    || self.one(mapped.ty)
                    || self.span(mapped.members)
            }
            TypeNodeKind::IndexedAccess { obj, index } => self.one(obj) || self.one(index),
            TypeNodeKind::Typeof { args, expr, .. } => self.one(expr) || self.list(args),
            TypeNodeKind::Predicate { ty, asserts, .. } => {
                self.part(node, Part::Keyword, asserts)
                    || self.one(node.with(Part::Name))
                    || self.one(ty)
            }
        }
    }

    fn part_of(&mut self, part: Part, row: Node) -> bool {
        let file = self.file;
        let data = file.data(row);
        let statement = match data {
            NodeData::Stmt(s) => Some(file[s].kind),
            _ => None,
        };
        match part {
            Part::Label
            | Part::BindingsName
            | Part::NameLiteral
            | Part::Operand
            | Part::Head
            | Part::Tail
            | Part::Specifier
            | Part::Namespace
            | Part::LocalName => false,
            Part::Keyword => self.part(row, Part::Name, file.is_import_call_with_phase(row)),
            Part::Literal => {
                file.kind_of_part(part, row) == Kind::PrefixUnaryExpression
                    && self.one(row.with(Part::Operand))
            }
            Part::ConstType => self.one(row.with(Part::Name)),
            // The placeholder for the empty `{}` is positioned at the brace. The dots of `{...e}` belong to the
            // `JsxExpression`.
            Part::JsxExpression => match data {
                NodeData::Expr(e) => match file[e].kind {
                    ExprKind::Missing if file.text.get(file[e].pos as usize) == Some(&b'{') => {
                        false
                    }
                    ExprKind::Spread(inner) => self.one(inner),
                    _ => self.one(e),
                },
                _ => false,
            },
            // `ComputedPropertyName`
            Part::Name | Part::PropertyName => match file.key_of(row) {
                (PropKey::Computed(e), _) => self.one(e),
                (_, NameKind::ComputedString | NameKind::ComputedNumber) => {
                    self.one(row.with(Part::NameLiteral))
                }
                (_, NameKind::Jsx) => {
                    file.kind_of_name(part, row) == Kind::JsxNamespacedName
                        && (self.one(row.with(Part::Namespace))
                            || self.one(row.with(Part::LocalName)))
                }
                _ => false,
            },
            Part::Body => match statement {
                Some(StmtKind::Module(m)) => self.list(file[m].body),
                Some(StmtKind::Switch { cases, .. }) => self.span(cases),
                _ => match file.fns.get(file.function_of(row).idx()).map(|f| f.body) {
                    Some(FnBody::Block(statements)) => self.list(statements),
                    _ => false,
                },
            },
            Part::CatchClause => match statement {
                Some(StmtKind::Try { param, handler, .. }) => self.one(param) || self.one(handler),
                _ => false,
            },
            Part::Extends => match (statement, file.classes.get(file.class_of(row).idx())) {
                (Some(StmtKind::Interface(i)), _) => {
                    self.list(file[i].extends) || self.list(file[i].other_heritage)
                }
                (_, Some(class)) => {
                    self.part(row, Part::Base, class.extends.is_some())
                        || self.list(class.other_extends)
                }
                _ => false,
            },
            Part::Implements => match file.classes.get(file.class_of(row).idx()) {
                Some(class) => self.list(class.implements) || self.list(class.other_implements),
                None => false,
            },
            Part::Base => match file.classes.get(file.class_of(row).idx()) {
                Some(class) => self.one(class.extends) || self.list(class.extends_args),
                None => false,
            },
            // `Left`, `Right`
            Part::Qualified => {
                let left = Node(row.0 - 1);
                let is_qualified =
                    matches!(file.data(left), NodeData::Name(n) if file[n].is_qualified());
                self.one(if is_qualified {
                    left.with(Part::Qualified)
                } else {
                    left
                }) || self.one(row)
            }
            Part::Span => {
                (match data {
                    NodeData::Expr(e) => self.one(e),
                    _ => self.one(row),
                }) || self.one(row.with(Part::Tail))
            }
            Part::DeclarationList => match statement {
                Some(StmtKind::Var(declarations)) => self.span(declarations),
                _ => false,
            },
            Part::ImportClause => match statement {
                Some(StmtKind::Import(i)) => {
                    let has_bindings = file[i].namespace.is_some()
                        || file[i].has_named_imports
                        || file[i].default.is_none();
                    self.part(row, Part::Name, file[i].default.is_some())
                        || self.part(row, Part::NamedBindings, has_bindings)
                }
                _ => false,
            },
            Part::NamedBindings => match statement {
                Some(StmtKind::Import(i)) if file[i].namespace.is_some() => {
                    self.one(row.with(Part::BindingsName))
                }
                Some(StmtKind::Import(i)) => self.span(file[i].named),
                _ => false,
            },
            Part::ExportClause => match statement {
                Some(StmtKind::ExportNamed(x)) => self.span(file[x].items),
                _ => self.one(row.with(Part::BindingsName)),
            },
            Part::ModuleReference => match statement {
                Some(StmtKind::ImportEquals(i)) => {
                    let is_string = matches!(file[i].target, ImportEqualsTarget::Require(spec) if spec.is_some());
                    self.part(row, Part::Specifier, is_string) || self.one(file[i].expression)
                }
                _ => false,
            },
            Part::Opening => match file.jsx_at(row) {
                Some(jsx) => {
                    self.one(jsx.tag)
                        || self.list(jsx.type_args)
                        || self.part(row, Part::Attributes, jsx.tag.is_some())
                }
                None => false,
            },
            Part::Closing => (file.jsx_at(row)).is_some_and(|jsx| self.one(jsx.close_tag)),
            Part::Attributes => (file.jsx_at(row)).is_some_and(|jsx| self.span(jsx.attrs)),
        }
    }
}

impl<'s> File<'s> {
    /// Returns the handle of the node that `id` is, or is the second HIR node of.
    #[inline]
    pub fn node(&self, id: impl ToNode) -> Node {
        id.to_node(self)
    }

    /// Returns the JSX element or fragment at `row`, if it's one.
    #[inline(always)]
    fn jsx_at(&self, row: Node) -> Option<&Jsx> {
        match self.data(row) {
            NodeData::Expr(e) => match self[e].kind {
                ExprKind::Jsx(j) => Some(&self[j]),
                _ => None,
            },
            _ => None,
        }
    }

    #[inline]
    fn parents(&self) -> &Parents {
        match (self.lazy.cells.parents).get() {
            Some(parents) => parents,
            None => self.init_parents(),
        }
    }

    #[cold]
    #[inline(never)]
    fn init_parents(&self) -> &Parents {
        (self.lazy.cells.parents).get_or_init(|| self.compute_parents())
    }

    /// `node.Parent`. `NONE` for the file, and for a HIR node that's unreachable from the file.
    #[inline(always)]
    pub fn parent(&self, node: Node) -> Node {
        match self.parents().rows.get(node.idx()) {
            Some(&parent) => parent,
            None => self.parent_of_part(node),
        }
    }

    /// The nearest node above `node` that can hold a declaration. A walk of these skips the operators of a long expression and
    /// the tests of a long `else if`.
    pub fn nearest_holder(&self, node: Node) -> Node {
        // Most are found in fewer steps than a table of the file is worth.
        const STEPS_WITHOUT_TABLE: usize = 16;
        let mut at = self.parent(node);
        for _ in 0..STEPS_WITHOUT_TABLE {
            if !self.holds_no_declaration(at) {
                return at;
            }
            at = self.parent(at);
        }
        match self.holds_no_declaration(at) {
            true => self.nearest_holders()[at.idx()],
            false => at,
        }
    }

    fn nearest_holders(&self) -> &[Node] {
        (self.lazy.cells.nearest_holders).get_or_init(|| self.compute_nearest_holders())
    }

    fn compute_nearest_holders(&self) -> Box<[Node]> {
        const UNKNOWN: Node = Node(u32::MAX - 1);
        let rows = &self.parents().rows;
        let mut holders = vec![UNKNOWN; rows.len()];
        let mut below: Vec<usize> = Vec::new();
        for start in 0..rows.len() {
            let mut at = start;
            let holder = loop {
                if holders[at] != UNKNOWN {
                    break holders[at];
                }
                below.push(at);
                let parent = rows[at];
                if !self.holds_no_declaration(parent) {
                    break parent;
                }
                at = parent.idx();
            };
            for node in below.drain(..) {
                holders[node] = holder;
            }
        }
        holders.into()
    }

    fn holds_no_declaration(&self, node: Node) -> bool {
        let is_declaration = |statement: StmtId| {
            statement.is_some()
                && matches!(
                    self[statement].kind,
                    StmtKind::Enum(_) | StmtKind::Module(_) | StmtKind::Fn(_) | StmtKind::Class(_)
                )
        };
        match self.data(node) {
            NodeData::Expr(_) | NodeData::Paren(_) => true,
            NodeData::Stmt(statement) => match self[statement].kind {
                StmtKind::If { yes, no, .. } => !is_declaration(yes) && !is_declaration(no),
                _ => false,
            },
            _ => false,
        }
    }

    /// How many HIR nodes the most deeply nested one has above it.
    pub fn deepest_nesting(&self) -> u32 {
        const UNKNOWN: u32 = u32::MAX;
        let rows = &self.parents().rows;
        let mut depths = vec![UNKNOWN; rows.len()];
        let mut below: Vec<usize> = Vec::new();
        let mut deepest = 0;
        for start in 0..rows.len() {
            let mut at = start;
            let mut above = loop {
                if depths[at] != UNKNOWN {
                    break Some(depths[at]);
                }
                below.push(at);
                let mut parent = rows[at];
                // A part may be around its own HIR node (`Part::Span`).
                while parent.is_some() && parent.part().is_some() {
                    parent = self.parent_of_part(parent);
                }
                match parent {
                    Node::NONE => break None,
                    parent => at = parent.idx(),
                }
            };
            while let Some(node) = below.pop() {
                let depth = above.map_or(0, |above| above + 1);
                depths[node] = depth;
                above = Some(depth);
            }
            deepest = deepest.max(depths[start]);
        }
        deepest
    }

    fn parent_of_part(&self, node: Node) -> Node {
        let row = node.row();
        let is_import = || matches!(self.data(row), NodeData::Stmt(s) if matches!(self[s].kind, StmtKind::Import(_)));
        match node.part() {
            None => Node::NONE,
            Some(Part::Span | Part::Qualified | Part::JsxExpression) => {
                let wrapper_parents = &self.parents().wrapper_parents;
                let at = wrapper_parents.binary_search_by_key(&node, |&(wrapper, _)| wrapper);
                at.map_or(Node::NONE, |at| wrapper_parents[at].1)
            }
            Some(Part::Base) => row.with(Part::Extends),
            Some(Part::NameLiteral) if matches!(self.data(row), NodeData::PatProp(_)) => {
                row.with(Part::PropertyName)
            }
            Some(Part::NameLiteral) => row.with(Part::Name),
            Some(Part::Operand) => row.with(Part::Literal),
            Some(Part::Tail) => row.with(Part::Span),
            Some(Part::Namespace | Part::LocalName)
                if matches!(self.data(row), NodeData::Prop(_)) =>
            {
                row.with(Part::Name)
            }
            Some(Part::Name) if matches!(self.data(row), NodeData::Expr(e) if matches!(self[e].kind, ExprKind::AsConst(_))) => {
                row.with(Part::ConstType)
            }
            Some(Part::Name) if matches!(self.data(row), NodeData::Expr(e) if matches!(self[e].kind, ExprKind::ImportCall { .. })) => {
                row.with(Part::Keyword)
            }
            Some(Part::Specifier) if matches!(self.data(row), NodeData::Stmt(s) if matches!(self[s].kind, StmtKind::ImportEquals(_))) => {
                row.with(Part::ModuleReference)
            }
            // In the head of a `for`.
            Some(Part::DeclarationList) if self.is_for_initializer(row) => self.parent(row),
            Some(Part::Name) if is_import() => row.with(Part::ImportClause),
            Some(Part::NamedBindings) => row.with(Part::ImportClause),
            Some(Part::BindingsName) if is_import() => row.with(Part::NamedBindings),
            Some(Part::BindingsName) => row.with(Part::ExportClause),
            Some(Part::Attributes) if !self.kind(row).eq(&Kind::JsxSelfClosingElement) => {
                row.with(Part::Opening)
            }
            Some(_) => row,
        }
    }

    /// True if the statement `row` is the contents of the head of its parent `for` statement.
    fn is_for_initializer(&self, row: Node) -> bool {
        match (self.data(row), self.data(self.parent(row))) {
            (NodeData::Stmt(s), NodeData::Stmt(above)) => matches!(
                self[above].kind,
                StmtKind::For { init: head, .. }
                    | StmtKind::ForIn { left: head, .. }
                    | StmtKind::ForOf { left: head, .. } if head == s
            ),
            _ => false,
        }
    }

    /// Half of all nodes are leaves, and the traversal doesn't need to revisit those.
    #[inline(always)]
    fn may_have_child_rows(&self, data: NodeData, node: Node) -> bool {
        match data {
            NodeData::Expr(e) => !matches!(
                self[e].kind,
                ExprKind::Missing
                    | ExprKind::Ident(_)
                    | ExprKind::PrivateIdentifier(_)
                    | ExprKind::This
                    | ExprKind::Super
                    | ExprKind::Null
                    | ExprKind::True
                    | ExprKind::False
                    | ExprKind::Number(_)
                    | ExprKind::String(_)
                    | ExprKind::BigInt(_)
                    | ExprKind::Regex { .. }
                    | ExprKind::Decimal(_)
                    | ExprKind::JsxText(_)
                    | ExprKind::ImportMeta
                    | ExprKind::NewTarget(_)
            ),
            NodeData::Pat(p) => !matches!(self[p].kind, PatKind::Missing | PatKind::Ident(_)),
            NodeData::Type(t) => !matches!(
                self[t].kind,
                TypeNodeKind::Keyword(_)
                    | TypeNodeKind::StringLit(_)
                    | TypeNodeKind::NumberLit(_)
                    | TypeNodeKind::BigIntLit { .. }
                    | TypeNodeKind::BoolLit(_)
                    | TypeNodeKind::UniqueSymbol
            ),
            NodeData::Modifier(m) => matches!(self[m].kind, ModifierKind::Decorator(_)),
            NodeData::Name(_) | NodeData::ImportSpec(_) | NodeData::ExportSpec(_) => false,
            // They're inserted between child and parent afterwards.
            NodeData::Paren(_) => false,
            // An element that's only its type isn't a node, and comes after the tuple that contains the type.
            NodeData::TupleElem(e) => e.to_node(self) == node,
            NodeData::Part(
                Part::Label
                | Part::BindingsName
                | Part::NameLiteral
                | Part::Literal
                | Part::Operand
                | Part::Head
                | Part::Tail
                | Part::ConstType
                | Part::Specifier
                | Part::Keyword
                | Part::Namespace
                | Part::LocalName,
                _,
            ) => false,
            NodeData::Part(Part::Name | Part::PropertyName, row) => {
                matches!(self.key_of(row).0, PropKey::Computed(_))
            }
            _ => true,
        }
    }

    /// Computed lazily when the first parent is requested, which never happens for most files of a program. Iterates
    /// over the HIR nodes in order instead of top-down from the file, which needs no stack and never visits a HIR node
    /// twice. A HIR node is created after its children. So when two HIR nodes have the same child (a HIR node that
    /// isn't a tsgo node, or that's unreachable, has the children of the node around it), the later one is the tsgo
    /// node and overwrites the earlier one.
    #[cold]
    fn compute_parents(&self) -> Parents {
        let total = self.bases.0[VECTORS];
        let mut rows = vec![Node::NONE; total as usize];
        let mut wrapper_parents = Vec::new();
        // The current HIR node or part, and the parts of that HIR node that have children.
        let (current_node, open) = (Cell::new(Node::NONE), OpenParts::default());
        let mut visit_part = |child: Node, part: Part, rows: &mut [Node]| {
            let node = current_node.get();
            match part {
                Part::Span | Part::Qualified | Part::JsxExpression => {
                    wrapper_parents.push((child, node));
                }
                // In the head of a `for` it represents its HIR node, which isn't a tsgo node.
                Part::DeclarationList if child.row() != node.row() => {
                    rows[child.row().idx()] = node;
                    return;
                }
                // The name of an expression or a statement is an identifier.
                Part::Name if child.row().0 < self.bases.0[2] => return,
                Part::Name | Part::PropertyName
                    if !self.may_have_child_rows(NodeData::Part(part, child.row()), child) =>
                {
                    return;
                }
                Part::Label
                | Part::BindingsName
                | Part::NameLiteral
                | Part::Literal
                | Part::Operand
                | Part::Head
                | Part::Tail
                | Part::ConstType
                | Part::Specifier
                | Part::Keyword
                | Part::Namespace
                | Part::LocalName => return,
                // Derived from the HIR node.
                _ => {}
            }
            open.push(child);
        };
        // Most children are HIR nodes. The parts are handled behind a `dyn`, so that the rest is small enough to inline.
        let visit_part: &mut dyn FnMut(Node, Part, &mut [Node]) = &mut visit_part;
        let mut visit = |child: Node| {
            match child.part() {
                None => rows[child.idx()] = current_node.get(),
                Some(part) => visit_part(child, part, &mut rows),
            }
            false
        };
        let mut v = Children {
            file: self,
            visit: &mut visit,
        };
        self.children_of_all_rows(&mut v, &current_node, &open);
        // The parentheses are inserted afterwards, because their list is short, whereas a lookup in it for every
        // expression isn't cheap.
        for p in 0..self.parens.len() as u32 {
            let parentheses = ParenId(p).row(self);
            let inner = self.expression(parentheses).row();
            rows[parentheses.idx()] = rows[inner.idx()];
            if rows[inner.idx()].is_some() {
                rows[inner.idx()] = parentheses;
            }
        }
        // The later entry wins here too.
        if !wrapper_parents.is_sorted_by_key(|&(inner, _)| inner) {
            wrapper_parents.shared_sort_by_key(|&(inner, _)| inner);
        }
        wrapper_parents.dedup_by(|later, retained| {
            let is_same = later.0 == retained.0;
            if is_same {
                *retained = *later;
            }
            is_same
        });
        Parents {
            rows: rows.into(),
            wrapper_parents: wrapper_parents.into(),
        }
    }

    /// `FindAncestor`
    pub fn find_ancestor(&self, mut node: Node, mut found: impl FnMut(Node) -> bool) -> Node {
        while node.is_some() && !found(node) {
            node = self.parent(node);
        }
        node
    }

    /// `FunctionLikeData`: the `Func` of a function-like.
    pub fn function_of(&self, node: Node) -> FnId {
        match self.data(node) {
            NodeData::Expr(e) => match self[e].kind {
                ExprKind::Fn(f) => f,
                _ => FnId::NONE,
            },
            NodeData::Stmt(s) => match self[s].kind {
                StmtKind::Fn(f) => f,
                _ => FnId::NONE,
            },
            NodeData::Type(t) => match self[t].kind {
                TypeNodeKind::Fn(f) => f,
                _ => FnId::NONE,
            },
            NodeData::Member(m) => self[m].func,
            NodeData::Prop(p) => self.method_of(p),
            _ => FnId::NONE,
        }
    }

    /// `ClassLikeData`: the `Class` of a class-like.
    pub fn class_of(&self, node: Node) -> ClassId {
        match self.data(node) {
            NodeData::Expr(e) => match self[e].kind {
                ExprKind::Class(c) => c,
                _ => ClassId::NONE,
            },
            NodeData::Stmt(s) => match self[s].kind {
                StmtKind::Class(c) => c,
                _ => ClassId::NONE,
            },
            _ => ClassId::NONE,
        }
    }

    /// Returns the function of an object literal's method or accessor.
    fn method_of(&self, p: PropId) -> FnId {
        match (
            self[p].kind,
            self.exprs.get(self[p].value.idx()).map(|e| e.kind),
        ) {
            (PropKind::Method | PropKind::Getter | PropKind::Setter, Some(ExprKind::Fn(f))) => f,
            _ => FnId::NONE,
        }
    }

    /// True for `<T>operand`, which starts before its operand (parentheses included), and false for `operand as T`.
    pub(crate) fn is_type_assertion(&self, e: ExprId, operand: ExprId) -> bool {
        self[e].pos < open_parenthesis(self, operand).unwrap_or(self[operand].pos)
    }

    /// True if the const assertion `e` was made from a `@type {const}` tag (`makeNewCast`), so nothing of it but its
    /// operand is in the source.
    pub(crate) fn is_reparsed_const_assertion(&self, e: ExprId, operand: ExprId) -> bool {
        let last = parentheses_around(self, operand).last();
        let (pos, end) = last.map_or((self[operand].pos, self[operand].end), |p| (p.1, p.2));
        (self[e].pos, self[e].end) == (pos, end)
    }

    /// Returns the position of the `:` of the `JsxNamespacedName` that starts at `pos`, or `None` if the name there is
    /// a plain identifier. The name before the `:` can be missing, with or without a `#name` in its place.
    fn colon_of_jsx_name(&self, pos: u32) -> Option<u32> {
        let end = jsx_identifier_name_end(&self.text, pos as usize);
        let colon = skip_trivia(&self.text, end);
        (self.text.get(colon) == Some(&b':')).then_some(colon as u32)
    }

    /// Returns where the half `part` of the `JsxNamespacedName` of `row` is, and true if it's a missing identifier. A
    /// missing one follows the `#name` that `parseJsxIdentifierName` consumed for it, or else is at a token that isn't
    /// a name.
    fn half_of_jsx_name(&self, part: Part, row: Node) -> (u32, bool) {
        let name = self.start(self.parent_of_part(row.with(part)));
        let token = match part {
            Part::Namespace => name,
            _ => match self.colon_of_jsx_name(name) {
                Some(colon) => self.token_after(colon + 1),
                None => return (0, false),
            },
        };
        let end = jsx_identifier_name_end(&self.text, token as usize) as u32;
        match self.text.get(token as usize) {
            Some(b'#') if end > token => (end, true),
            _ => (token, end == token),
        }
    }

    /// True if `e` is a JSX tag name of the form `a:b`. Other strings are ruled out by position. A string literal
    /// starts with its quote, and `JsxText` starts after a `>` or a `}`.
    fn is_namespaced_tag_name(&self, e: ExprId) -> bool {
        let pos = self[e].pos as usize;
        !matches!(self.text.get(pos), None | Some(b'"' | b'\'' | b'`'))
            && matches!(
                self.text[..skip_trivia_back(&self.text, pos)].last(),
                Some(b'<' | b'/')
            )
            && self.colon_of_jsx_name(self[e].pos).is_some()
    }

    /// True for the `import` of an `import.x` that's neither `import.meta` nor called. The keyword of a `MetaProperty`
    /// isn't a node.
    #[inline(always)]
    fn is_import_keyword(&self, e: ExprId) -> bool {
        matches!(self[e].kind, ExprKind::Missing)
            && (self.text.get(self[e].pos as usize..))
                .is_some_and(|rest| rest.starts_with(b"import"))
    }

    /// `import.defer("m")`, `import.source("m")`
    fn is_import_call_with_phase(&self, row: Node) -> bool {
        matches!(self.data(row), NodeData::Expr(e) if matches!(self[e].kind, ExprKind::ImportCall { phase, .. }
            if phase != ImportPhase::Evaluation))
    }

    fn is_self_closing(&self, j: JsxId) -> bool {
        self[j].tag.is_some() && self[j].close_pos == u32::MAX
    }

    /// Returns the `B` of `namespace A.B`, which is the body of `A` without a block.
    pub fn nested_namespace(&self, m: ModuleId) -> Option<StmtId> {
        let mut body = self.ids(self[m].body);
        match (body.next(), body.next()) {
            (Some(only), None) if is_nested_namespace(self, only) => Some(only),
            _ => None,
        }
    }

    /// Returns the key of a member, property, binding element or enum member, and its syntactic form.
    pub fn key_of(&self, row: Node) -> (PropKey, NameKind) {
        match self.data(row) {
            NodeData::Member(m) => {
                let flags = self[m].flags;
                let is_string = flags.contains(Flags::STRING_NAME);
                let kind = match flags.contains(Flags::COMPUTED_NAME) {
                    true if is_string => NameKind::ComputedString,
                    true => NameKind::ComputedNumber,
                    false if is_string => NameKind::StringLiteral,
                    false if flags.contains(Flags::LITERAL_NAME) => NameKind::NumericLiteral,
                    false => NameKind::Identifier,
                };
                (self[m].key, kind)
            }
            NodeData::Prop(p) => (self[p].key, self[p].name_kind),
            NodeData::PatProp(p) => (self[p].key, self[p].name_kind),
            NodeData::EnumMember(m) if self[m].computed_name.is_some() => (
                PropKey::Computed(self[m].computed_name),
                NameKind::Identifier,
            ),
            NodeData::EnumMember(m) => (PropKey::Name(self[m].name), self[m].name_kind),
            _ => (PropKey::None, NameKind::Identifier),
        }
    }

    /// `node.Text()` for a name, an identifier or a string. Returns `NONE` if it has none, or if the HIR doesn't store
    /// it.
    pub fn text(&self, node: Node) -> Atom {
        let statement = |row: Node| match self.data(row) {
            NodeData::Stmt(s) => Some(self[s].kind),
            _ => None,
        };
        match self.data(node) {
            NodeData::Expr(e) => match self[e].kind {
                ExprKind::Ident(text)
                | ExprKind::PrivateIdentifier(text)
                | ExprKind::String(text)
                | ExprKind::JsxText(text)
                | ExprKind::BigInt(text) => text,
                _ => Atom::NONE,
            },
            NodeData::Pat(p) => match self[p].kind {
                PatKind::Ident(text) => text,
                _ => Atom::NONE,
            },
            NodeData::Name(n) => self[n].text,
            NodeData::Part(Part::Label, row) => match statement(row) {
                Some(
                    StmtKind::Labeled { label, .. }
                    | StmtKind::Break(label)
                    | StmtKind::Continue(label),
                ) => label,
                _ => Atom::NONE,
            },
            NodeData::Part(Part::Specifier, row) => match statement(row) {
                Some(StmtKind::Import(i)) => self[i].spec,
                Some(StmtKind::ExportNamed(x)) => self[x].spec,
                Some(StmtKind::ExportStar { spec, .. }) => spec,
                _ => Atom::NONE,
            },
            NodeData::Part(Part::BindingsName, row) => match statement(row) {
                Some(StmtKind::Import(i)) => self[i].namespace,
                Some(StmtKind::ExportStar { alias, .. }) => alias,
                _ => Atom::NONE,
            },
            NodeData::Part(Part::PropertyName, row) => match self.data(row) {
                NodeData::ImportSpec(s) => self[s].imported,
                NodeData::ExportSpec(s) => self[s].local,
                _ => self.key_of(row).0.name().unwrap_or(Atom::NONE),
            },
            NodeData::Part(Part::NameLiteral, row) => {
                self.key_of(row).0.name().unwrap_or(Atom::NONE)
            }
            NodeData::Part(Part::Name, row) => match self.data(row) {
                NodeData::Expr(e) => match self.checked_kind(e) {
                    ExprKind::Dot { name, .. } | ExprKind::NewTarget(name) => name,
                    ExprKind::AsConst(_) => known::r#const,
                    ExprKind::Fn(f) => self[f].name,
                    ExprKind::Class(c) => self[c].name,
                    _ => Atom::NONE,
                },
                NodeData::Stmt(s) => match self[s].kind {
                    StmtKind::Fn(f) => self[f].name,
                    StmtKind::Class(c) => self[c].name,
                    StmtKind::Interface(i) => self[i].name,
                    StmtKind::TypeAlias(a) => self[a].name,
                    StmtKind::Enum(e) => self[e].name,
                    StmtKind::Module(m) => match self[m].name {
                        ModuleName::Ident(name) | ModuleName::String(name) => name,
                        ModuleName::Global => known::global,
                    },
                    StmtKind::ImportEquals(i) => self[i].name,
                    StmtKind::Import(i) => self[i].default,
                    StmtKind::ExportAsNamespace(name) => name,
                    _ => Atom::NONE,
                },
                NodeData::TypeParam(p) => self[p].name,
                NodeData::Type(t) => match self[t].kind {
                    TypeNodeKind::Predicate { param, .. } => param,
                    _ => Atom::NONE,
                },
                NodeData::ImportSpec(s) => self[s].local,
                NodeData::ExportSpec(s) => self[s].exported,
                NodeData::TupleElem(e) => self[e].name,
                _ if self.key_of(row).0 == PropKey::None && self.kind(node) == Kind::Identifier => {
                    known::empty
                }
                _ => self.key_of(row).0.name().unwrap_or(Atom::NONE),
            },
            _ => Atom::NONE,
        }
    }

    /// `node.Name()`
    pub fn name(&self, node: Node) -> Node {
        let named = |name: Atom| {
            if name.is_some() {
                node.with(Part::Name)
            } else {
                Node::NONE
            }
        };
        match self.data(node) {
            NodeData::Expr(e) => match self.checked_kind(e) {
                ExprKind::Dot { .. } | ExprKind::ImportMeta | ExprKind::NewTarget(_) => {
                    node.with(Part::Name)
                }
                ExprKind::Fn(f) => named(self[f].name),
                ExprKind::Class(c) => named(self[c].name),
                _ => Node::NONE,
            },
            NodeData::Stmt(s) => match self[s].kind {
                StmtKind::Fn(f) => named(self[f].name),
                StmtKind::Class(c) => named(self[c].name),
                StmtKind::Interface(_)
                | StmtKind::TypeAlias(_)
                | StmtKind::Enum(_)
                | StmtKind::Module(_)
                | StmtKind::ImportEquals(_)
                | StmtKind::ExportAsNamespace(_) => node.with(Part::Name),
                _ => Node::NONE,
            },
            NodeData::Member(m) => self.name_of_member(m, node),
            NodeData::Prop(p) => self.name_of_prop(p, node),
            NodeData::EnumMember(_)
            | NodeData::TypeParam(_)
            | NodeData::ImportSpec(_)
            | NodeData::ExportSpec(_) => node.with(Part::Name),
            NodeData::TupleElem(e) => named(self[e].name),
            NodeData::Param(p) => self.node(self[p].pat),
            NodeData::VarDecl(d) => self.node(self[d].pat),
            NodeData::PatProp(p) => self.node(self[p].value),
            NodeData::PatElem(e) => self.node(self[e].pat),
            NodeData::Part(Part::Qualified, row) => row,
            NodeData::Part(Part::ImportClause, row) => match self.data(row) {
                NodeData::Stmt(s) => match self[s].kind {
                    StmtKind::Import(i) if self[i].default.is_some() => row.with(Part::Name),
                    _ => Node::NONE,
                },
                _ => Node::NONE,
            },
            NodeData::Part(Part::NamedBindings | Part::ExportClause, row)
                if matches!(
                    self.kind(node),
                    Kind::NamespaceImport | Kind::NamespaceExport
                ) =>
            {
                row.with(Part::BindingsName)
            }
            _ => Node::NONE,
        }
    }

    #[inline]
    fn name_of_member(&self, m: MemberId, node: Node) -> Node {
        match self[m].kind {
            MemberKind::Property | MemberKind::Method | MemberKind::Getter | MemberKind::Setter => {
                node.with(Part::Name)
            }
            _ => Node::NONE,
        }
    }

    #[inline]
    fn name_of_prop(&self, p: PropId, node: Node) -> Node {
        match self[p].kind {
            // The name of `{ a }` and of `{ a = 1 }` is an expression.
            PropKind::Shorthand => match self.exprs.get(self[p].value.idx()).map(|e| e.kind) {
                Some(ExprKind::Assign { target, .. }) => self.node(target),
                _ => self.node(self[p].value),
            },
            PropKind::Spread => Node::NONE,
            _ => node.with(Part::Name),
        }
    }

    /// `node.PropertyName()`
    pub fn property_name(&self, node: Node) -> Node {
        let exists = match self.data(node) {
            NodeData::ImportSpec(s) => self[s].imported_pos != self[s].pos,
            NodeData::ExportSpec(s) => self[s].local_pos != self[s].pos,
            // `parseObjectBindingElement`: only an identifier is a name without a property name.
            NodeData::PatProp(p) => {
                let name = &self[self[p].value];
                self[p].key != PropKey::None
                    && (self[p].key_pos != name.pos || !matches!(name.kind, PatKind::Ident(_)))
            }
            _ => false,
        };
        if exists {
            node.with(Part::PropertyName)
        } else {
            Node::NONE
        }
    }

    /// `node.ForEachChild`: the children in source order, until `visit` returns true.
    pub fn for_each_child(&self, node: Node, visit: &mut dyn FnMut(Node) -> bool) -> bool {
        let mut v = Children::<false, _> { file: self, visit };
        v.children(self.data(node), node)
    }

    /// Computes the data that `node` and `data` read. No HIR node is added afterwards.
    pub fn finish_nodes(&mut self) {
        self.bases = self.node_bases();
    }

    #[inline]
    fn owners(&self) -> &Owners {
        match (self.lazy.cells.owners).get() {
            Some(owners) => owners,
            None => self.init_owners(),
        }
    }

    #[cold]
    #[inline(never)]
    fn init_owners(&self) -> &Owners {
        (self.lazy.cells.owners).get_or_init(|| self.compute_owners())
    }

    /// Computed lazily when the first owner is requested. A linter without type information never requests one.
    #[cold]
    fn compute_owners(&self) -> Owners {
        let mut fn_nodes = vec![Node::NONE; self.fns.len()];
        let mut class_nodes = vec![Node::NONE; self.classes.len()];
        for (i, statement) in self.stmts.iter().enumerate() {
            match statement.kind {
                StmtKind::Fn(f) => fn_nodes[f.idx()] = StmtId(i as u32).row(self),
                StmtKind::Class(c) => class_nodes[c.idx()] = StmtId(i as u32).row(self),
                _ => {}
            }
        }
        for (i, member) in self.members.iter().enumerate() {
            if member.func.is_some() {
                fn_nodes[member.func.idx()] = MemberId(i as u32).row(self);
            }
        }
        for (i, ty) in self.types.iter().enumerate() {
            if let TypeNodeKind::Fn(f) = ty.kind {
                fn_nodes[f.idx()] = TypeNodeId(i as u32).row(self);
            }
        }
        for i in 0..self.props.len() as u32 {
            let method = self.method_of(PropId(i));
            if method.is_some() {
                fn_nodes[method.idx()] = PropId(i).row(self);
            }
        }
        for (i, e) in self.exprs.iter().enumerate() {
            match e.kind {
                ExprKind::Fn(f) if fn_nodes[f.idx()].is_none() => {
                    fn_nodes[f.idx()] = ExprId(i as u32).row(self);
                }
                ExprKind::Class(c) => class_nodes[c.idx()] = ExprId(i as u32).row(self),
                _ => {}
            }
        }
        Owners {
            fns: fn_nodes.into(),
            classes: class_nodes.into(),
        }
    }

    /// `node.Kind`
    #[inline]
    pub fn kind(&self, node: Node) -> Kind {
        let known = self.known_kinds().get(node.idx());
        match known.map(|kind| kind.load(Ordering::Relaxed)) {
            None | Some(0) => self.compute_kind(node),
            Some(kind) => Kind::ALL
                .get(kind as usize)
                .map_or(Kind::Unknown, |&kind| kind),
        }
    }

    /// `kind` for a check that runs in almost every file, and would make each of them allocate `known_kinds`.
    pub(crate) fn kind_uncached(&self, node: Node) -> Kind {
        self.kind_from_hir(node)
    }

    /// Returns the kind of each HIR node that `kind` has computed, and 0, which is `Kind::Unknown`, for the others.
    #[inline]
    fn known_kinds(&self) -> &[AtomicU16] {
        match (self.lazy.cells.kinds).get() {
            Some(kinds) => &**kinds,
            None => self.init_known_kinds(),
        }
    }

    #[cold]
    #[inline(never)]
    fn init_known_kinds(&self) -> &[AtomicU16] {
        let total = self.bases.0[VECTORS] as usize;
        (self.lazy.cells.kinds).get_or_init(|| AtomicU16::zeroed_slice_in(total, Global))
    }

    #[cold]
    #[inline(never)]
    fn compute_kind(&self, node: Node) -> Kind {
        if let Some(part) = node.part() {
            return self.kind_of_part(part, node.row());
        }
        let kind = self.kind_from_hir(node);
        if let Some(known) = self.known_kinds().get(node.idx()) {
            known.store(kind as u16, Ordering::Relaxed);
        }
        kind
    }

    fn kind_from_hir(&self, node: Node) -> Kind {
        match self.data(node) {
            NodeData::None => Kind::Unknown,
            NodeData::File => Kind::SourceFile,
            NodeData::Part(part, row) => self.kind_of_part(part, row),
            NodeData::Expr(e) => self.kind_of_expr(e, node),
            NodeData::Stmt(s) => self.kind_of_stmt(s),
            NodeData::Type(t) => self.kind_of_type(t, node),
            NodeData::Pat(p) => match self[p].kind {
                PatKind::Missing => Kind::OmittedExpression,
                PatKind::Ident(_) => Kind::Identifier,
                PatKind::Object(_) => Kind::ObjectBindingPattern,
                PatKind::Array(_) => Kind::ArrayBindingPattern,
            },
            NodeData::PatElem(e) if matches!(self[self[e].pat].kind, PatKind::Missing) => {
                Kind::OmittedExpression
            }
            NodeData::PatProp(_) | NodeData::PatElem(_) => Kind::BindingElement,
            NodeData::Param(_) => Kind::Parameter,
            NodeData::TypeParam(_) => Kind::TypeParameter,
            NodeData::Member(m) => {
                let is_in_class = || self.class_of(self.parent(node)).is_some();
                kind_of_member(self[m].kind, is_in_class)
            }
            NodeData::Prop(p) => {
                let is_attribute = self[p].name_kind == NameKind::Jsx;
                match self[p].kind {
                    PropKind::Spread if is_attribute => Kind::JsxSpreadAttribute,
                    _ if is_attribute => Kind::JsxAttribute,
                    PropKind::Init
                        if !self.import_attributes.is_empty()
                            && self.kind(self.parent(node)) == Kind::ImportAttributes =>
                    {
                        Kind::ImportAttribute
                    }
                    PropKind::Init => Kind::PropertyAssignment,
                    PropKind::Shorthand => Kind::ShorthandPropertyAssignment,
                    PropKind::Spread => Kind::SpreadAssignment,
                    PropKind::Method => Kind::MethodDeclaration,
                    PropKind::Getter => Kind::GetAccessor,
                    PropKind::Setter => Kind::SetAccessor,
                }
            }
            NodeData::VarDecl(_) => Kind::VariableDeclaration,
            NodeData::Case(c) if self[c].test.is_none() => Kind::DefaultClause,
            NodeData::Case(_) => Kind::CaseClause,
            NodeData::EnumMember(_) => Kind::EnumMember,
            NodeData::ImportSpec(_) => Kind::ImportSpecifier,
            NodeData::ExportSpec(_) => Kind::ExportSpecifier,
            NodeData::TupleElem(e) if self[e].name.is_some() => Kind::NamedTupleMember,
            NodeData::TupleElem(e) if self[e].is_rest() => Kind::RestType,
            NodeData::TupleElem(_) => Kind::OptionalType,
            NodeData::Modifier(m) => match self[m].kind {
                ModifierKind::Decorator(_) => Kind::Decorator,
                ModifierKind::Keyword(flag) => kind_of_modifier(flag),
            },
            NodeData::Name(_) => Kind::Identifier,
            NodeData::Paren(_) => Kind::ParenthesizedExpression,
        }
    }

    fn kind_of_part(&self, part: Part, row: Node) -> Kind {
        let statement = || match self.data(row) {
            NodeData::Stmt(s) => Some(self[s].kind),
            _ => None,
        };
        let is_fragment = || self.kind(row) == Kind::JsxFragment;
        match part {
            Part::Name | Part::PropertyName => self.kind_of_name(part, row),
            Part::Label | Part::BindingsName | Part::Namespace | Part::LocalName => {
                Kind::Identifier
            }
            Part::NameLiteral if self.key_of(row).1 == NameKind::ComputedString => {
                Kind::StringLiteral
            }
            Part::NameLiteral => Kind::NumericLiteral,
            Part::Body => match statement() {
                Some(StmtKind::Module(_)) => Kind::ModuleBlock,
                Some(StmtKind::Switch { .. }) => Kind::CaseBlock,
                _ => Kind::Block,
            },
            Part::CatchClause => Kind::CatchClause,
            Part::Extends | Part::Implements => Kind::HeritageClause,
            Part::Base => Kind::ExpressionWithTypeArguments,
            Part::DeclarationList => Kind::VariableDeclarationList,
            Part::ImportClause => Kind::ImportClause,
            Part::NamedBindings => match statement() {
                Some(StmtKind::Import(i)) if self[i].namespace.is_some() => Kind::NamespaceImport,
                _ => Kind::NamedImports,
            },
            Part::ExportClause => match statement() {
                Some(StmtKind::ExportNamed(_)) => Kind::NamedExports,
                _ => Kind::NamespaceExport,
            },
            Part::ModuleReference => Kind::ExternalModuleReference,
            Part::Opening if is_fragment() => Kind::JsxOpeningFragment,
            Part::Opening => Kind::JsxOpeningElement,
            Part::Closing if is_fragment() => Kind::JsxClosingFragment,
            Part::Closing => Kind::JsxClosingElement,
            Part::Attributes => Kind::JsxAttributes,
            Part::Span if matches!(self.data(row), NodeData::Type(_)) => {
                Kind::TemplateLiteralTypeSpan
            }
            Part::Span => Kind::TemplateSpan,
            Part::Head => Kind::TemplateHead,
            Part::Tail => {
                let is_last = match (self.data(row), self.data(self.parent(row.with(Part::Span)))) {
                    (NodeData::Expr(e), NodeData::Expr(template)) => matches!(self[template].kind,
                        ExprKind::Template { exprs, .. } if self.ids(exprs).next_back() == Some(e)),
                    (NodeData::Type(t), NodeData::Type(template)) => matches!(self[template].kind,
                        TypeNodeKind::Template { types, .. } if self.ids(types).next_back() == Some(t)),
                    _ => true,
                };
                if is_last {
                    Kind::TemplateTail
                } else {
                    Kind::TemplateMiddle
                }
            }
            Part::ConstType => Kind::TypeReference,
            Part::JsxExpression => Kind::JsxExpression,
            Part::Specifier => Kind::StringLiteral,
            Part::Keyword => match self.data(row) {
                NodeData::Expr(_) if self.is_import_call_with_phase(row) => Kind::MetaProperty,
                NodeData::Expr(_) => Kind::ImportKeyword,
                NodeData::Type(_) => Kind::AssertsKeyword,
                _ => Kind::AwaitKeyword,
            },
            Part::Literal | Part::Operand => match self.data(row) {
                NodeData::Type(t) => match self[t].kind {
                    TypeNodeKind::Keyword(_) => Kind::NullKeyword,
                    TypeNodeKind::UniqueSymbol => Kind::SymbolKeyword,
                    TypeNodeKind::BoolLit(true) => Kind::TrueKeyword,
                    TypeNodeKind::BoolLit(false) => Kind::FalseKeyword,
                    TypeNodeKind::Template { .. } => Kind::NoSubstitutionTemplateLiteral,
                    TypeNodeKind::StringLit(_)
                        if self.text.get(self[t].pos as usize) == Some(&b'`') =>
                    {
                        Kind::NoSubstitutionTemplateLiteral
                    }
                    TypeNodeKind::StringLit(_) => Kind::StringLiteral,
                    TypeNodeKind::NumberLit(n)
                        if part == Part::Literal && self.numbers[n as usize].is_sign_negative() =>
                    {
                        Kind::PrefixUnaryExpression
                    }
                    TypeNodeKind::BigIntLit { negative: true, .. } if part == Part::Literal => {
                        Kind::PrefixUnaryExpression
                    }
                    TypeNodeKind::BigIntLit { .. } => Kind::BigIntLiteral,
                    _ => Kind::NumericLiteral,
                },
                _ => Kind::Unknown,
            },
            // The expression of an `ExpressionWithTypeArguments` is an expression.
            Part::Qualified => {
                let enclosing =
                    self.find_ancestor(row.with(part), |n| n.part() != Some(Part::Qualified));
                match self.kind(enclosing) {
                    Kind::ExpressionWithTypeArguments => Kind::PropertyAccessExpression,
                    _ => Kind::QualifiedName,
                }
            }
        }
    }

    fn kind_of_name(&self, part: Part, row: Node) -> Kind {
        match self.data(row) {
            NodeData::Expr(e) => match self.checked_kind(e) {
                ExprKind::Dot { .. } if is_private_name_at(self, self.name_pos(e)) => {
                    Kind::PrivateIdentifier
                }
                _ => Kind::Identifier,
            },
            NodeData::Stmt(s) => match self[s].kind {
                StmtKind::Module(m) if matches!(self[m].name, ModuleName::String(_)) => {
                    Kind::StringLiteral
                }
                _ => Kind::Identifier,
            },
            NodeData::PatProp(_) if part == Part::Name => Kind::Identifier,
            NodeData::Type(t) => match self[t].kind {
                TypeNodeKind::Predicate {
                    param: known::this, ..
                } => Kind::ThisType,
                _ => Kind::Identifier,
            },
            // `ModuleExportName`
            NodeData::ImportSpec(_) | NodeData::ExportSpec(_) => {
                match self.text.get(self.start_of_part(part, row) as usize) {
                    Some(b'"' | b'\'') => Kind::StringLiteral,
                    _ => Kind::Identifier,
                }
            }
            _ => match self.key_of(row) {
                (PropKey::Private(_), _) => Kind::PrivateIdentifier,
                (PropKey::Computed(_), _)
                | (_, NameKind::ComputedString | NameKind::ComputedNumber) => {
                    Kind::ComputedPropertyName
                }
                (_, NameKind::StringLiteral) => Kind::StringLiteral,
                // `1n` as the name of a class member.
                (PropKey::None, NameKind::NumericLiteral) => Kind::BigIntLiteral,
                (_, NameKind::NumericLiteral) => Kind::NumericLiteral,
                // The name of a JSX attribute. One that is a missing identifier isn't a `JsxNamespacedName`, whatever
                // follows it.
                (key, NameKind::Jsx) => {
                    let start = self.start_of_part(part, row);
                    match key != PropKey::Name(known::empty)
                        && self.colon_of_jsx_name(start).is_some()
                    {
                        true => Kind::JsxNamespacedName,
                        false => Kind::Identifier,
                    }
                }
                // A name that doesn't declare anything (`getDeclarationName`) is stored as no name.
                (_, NameKind::Identifier) => {
                    match self.text.get(self.start_of_part(part, row) as usize) {
                        Some(b'#') => Kind::PrivateIdentifier,
                        Some(b'0'..=b'9') => Kind::BigIntLiteral,
                        // The name of an `ImportAttribute`.
                        Some(b'"' | b'\'') => Kind::StringLiteral,
                        _ => Kind::Identifier,
                    }
                }
            },
        }
    }

    fn kind_of_expr(&self, e: ExprId, node: Node) -> Kind {
        let parent = || self.parent(node);
        let is_in = |kind: fn(&ExprKind) -> bool| matches!(self.data(parent()), NodeData::Expr(parent) if kind(&self[parent].kind));
        match self.checked_kind(e) {
            ExprKind::Missing if is_in(|parent| matches!(parent, ExprKind::Array(_))) => {
                Kind::OmittedExpression
            }
            ExprKind::Missing | ExprKind::Ident(_) => Kind::Identifier,
            // `typeof this.a` is an entity name.
            ExprKind::This if self.is_in_type_query(node) => Kind::Identifier,
            ExprKind::This => Kind::ThisKeyword,
            ExprKind::Super => Kind::SuperKeyword,
            ExprKind::Null => Kind::NullKeyword,
            ExprKind::True => Kind::TrueKeyword,
            ExprKind::False => Kind::FalseKeyword,
            ExprKind::Number(_) => Kind::NumericLiteral,
            ExprKind::PrivateIdentifier(_) => Kind::PrivateIdentifier,
            ExprKind::String(_) if self.is_namespaced_tag_name(e) => Kind::JsxNamespacedName,
            ExprKind::String(_) if self.jsx.is_empty() => self.kind_of_string_literal(e),
            // The name of a tag.
            ExprKind::String(_)
                if matches!(parent().part(), Some(Part::Opening | Part::Closing)) =>
            {
                Kind::Identifier
            }
            ExprKind::String(_) => match self.data(parent()) {
                NodeData::Expr(parent) if matches!(self[parent].kind, ExprKind::Jsx(_)) => {
                    match self[parent].kind {
                        ExprKind::Jsx(j) if self[j].tag == e => Kind::Identifier,
                        _ => Kind::JsxText,
                    }
                }
                _ => self.kind_of_string_literal(e),
            },
            ExprKind::JsxText(_) => Kind::JsxText,
            ExprKind::BigInt(_) => Kind::BigIntLiteral,
            // TypeScript has no other kind for a token that makes an object.
            ExprKind::Regex { .. } | ExprKind::Decimal(_) => Kind::RegularExpressionLiteral,
            ExprKind::Template { exprs, .. } if exprs.is_empty() => {
                Kind::NoSubstitutionTemplateLiteral
            }
            ExprKind::Template { .. } => Kind::TemplateExpression,
            ExprKind::TaggedTemplate(_) => Kind::TaggedTemplateExpression,
            ExprKind::Array(_) => Kind::ArrayLiteralExpression,
            ExprKind::Object(_) if self.import_attributes.iter().any(|of| of.1 == e) => {
                Kind::ImportAttributes
            }
            ExprKind::Object(_) => Kind::ObjectLiteralExpression,
            ExprKind::Fn(f) if self[f].kind == FnKind::Arrow => Kind::ArrowFunction,
            ExprKind::Fn(_) => Kind::FunctionExpression,
            ExprKind::Class(_) => Kind::ClassExpression,
            ExprKind::Dot { obj, .. } if self.is_import_keyword(obj) => Kind::MetaProperty,
            ExprKind::Dot { .. }
                if !self.type_query_ranges().is_empty()
                    && self.is_in_type_query(self.parent(node)) =>
            {
                Kind::QualifiedName
            }
            ExprKind::Dot { .. } => Kind::PropertyAccessExpression,
            ExprKind::Index { .. } => Kind::ElementAccessExpression,
            ExprKind::Call(_) | ExprKind::ImportCall { .. } => Kind::CallExpression,
            ExprKind::New(_) => Kind::NewExpression,
            ExprKind::Unary { op, .. } => match op {
                UnOp::Typeof => Kind::TypeOfExpression,
                UnOp::Void => Kind::VoidExpression,
                UnOp::Delete => Kind::DeleteExpression,
                UnOp::PostInc | UnOp::PostDec => Kind::PostfixUnaryExpression,
                _ => Kind::PrefixUnaryExpression,
            },
            ExprKind::Binary { .. } | ExprKind::Assign { .. } => Kind::BinaryExpression,
            ExprKind::Cond { .. } => Kind::ConditionalExpression,
            ExprKind::Spread(_) => Kind::SpreadElement,
            ExprKind::Await(_) => Kind::AwaitExpression,
            ExprKind::Yield { .. } => Kind::YieldExpression,
            // `<T>e` starts before its operand, parentheses included.
            ExprKind::As { expr, .. } | ExprKind::AsConst(expr)
                if self.is_type_assertion(e, expr) =>
            {
                Kind::TypeAssertionExpression
            }
            ExprKind::As { .. } | ExprKind::AsConst(_) => Kind::AsExpression,
            ExprKind::Satisfies { .. } => Kind::SatisfiesExpression,
            ExprKind::NonNull(_) => Kind::NonNullExpression,
            ExprKind::Instantiation { .. } => Kind::ExpressionWithTypeArguments,
            ExprKind::Jsx(j) if self[j].tag.is_none() => Kind::JsxFragment,
            ExprKind::Jsx(j) if self.is_self_closing(j) => Kind::JsxSelfClosingElement,
            ExprKind::Jsx(_) => Kind::JsxElement,
            ExprKind::ImportMeta | ExprKind::NewTarget(_) => Kind::MetaProperty,
        }
    }

    fn kind_of_string_literal(&self, e: ExprId) -> Kind {
        match self.text.get(self[e].pos as usize) {
            Some(b'`') => Kind::NoSubstitutionTemplateLiteral,
            _ => Kind::StringLiteral,
        }
    }

    fn kind_of_stmt(&self, s: StmtId) -> Kind {
        match self[s].kind {
            StmtKind::Empty => Kind::EmptyStatement,
            StmtKind::Debugger => Kind::DebuggerStatement,
            StmtKind::Expr(_) | StmtKind::Directive { .. } => Kind::ExpressionStatement,
            StmtKind::Var(_) => Kind::VariableStatement,
            StmtKind::Fn(_) => Kind::FunctionDeclaration,
            StmtKind::Class(_) => Kind::ClassDeclaration,
            StmtKind::Interface(_) => Kind::InterfaceDeclaration,
            StmtKind::TypeAlias(a) if self[a].flags.contains(Flags::REPARSED) => {
                Kind::JSTypeAliasDeclaration
            }
            StmtKind::TypeAlias(_) => Kind::TypeAliasDeclaration,
            StmtKind::Enum(_) => Kind::EnumDeclaration,
            StmtKind::Module(_) => Kind::ModuleDeclaration,
            StmtKind::Return(_) => Kind::ReturnStatement,
            StmtKind::If { .. } => Kind::IfStatement,
            StmtKind::For { .. } => Kind::ForStatement,
            StmtKind::ForIn { .. } => Kind::ForInStatement,
            StmtKind::ForOf { .. } => Kind::ForOfStatement,
            StmtKind::While { .. } => Kind::WhileStatement,
            StmtKind::DoWhile { .. } => Kind::DoStatement,
            StmtKind::With { .. } => Kind::WithStatement,
            StmtKind::Block(_) => Kind::Block,
            StmtKind::Switch { .. } => Kind::SwitchStatement,
            StmtKind::Try { .. } => Kind::TryStatement,
            StmtKind::Throw(_) => Kind::ThrowStatement,
            StmtKind::Break(_) => Kind::BreakStatement,
            StmtKind::Continue(_) => Kind::ContinueStatement,
            StmtKind::Labeled { .. } => Kind::LabeledStatement,
            StmtKind::Import(_) => Kind::ImportDeclaration,
            StmtKind::ImportEquals(_) => Kind::ImportEqualsDeclaration,
            StmtKind::ExportNamed(_) | StmtKind::ExportStar { .. } => Kind::ExportDeclaration,
            // `parseJSONText`
            StmtKind::ExportAssign(_) if self.kind == FileKind::Json => Kind::ExpressionStatement,
            StmtKind::ExportDefault(_) | StmtKind::ExportAssign(_) => Kind::ExportAssignment,
            StmtKind::ExportAsNamespace(_) => Kind::NamespaceExportDeclaration,
        }
    }

    /// True if there's a `?.` in the entity name `name`, which is an error.
    pub fn is_optional_chain(&self, name: Span<NameId>) -> bool {
        self.names[name.range()]
            .array_windows()
            .any(|[before, after]| {
                let between = self.text.get(before.pos() as usize..after.pos() as usize);
                between.is_some_and(|text| bun_core::strings::contains_char(text, b'?'))
            })
    }

    fn kind_of_type(&self, t: TypeNodeId, node: Node) -> Kind {
        match self[t].kind {
            TypeNodeKind::Error => Kind::Unknown,
            TypeNodeKind::Heritage { .. } => Kind::ExpressionWithTypeArguments,
            TypeNodeKind::Keyword(keyword) => match keyword {
                Keyword::Any => Kind::AnyKeyword,
                Keyword::Unknown => Kind::UnknownKeyword,
                Keyword::Never => Kind::NeverKeyword,
                Keyword::Void => Kind::VoidKeyword,
                Keyword::Undefined => Kind::UndefinedKeyword,
                Keyword::Null => Kind::LiteralType,
                Keyword::String => Kind::StringKeyword,
                Keyword::Number => Kind::NumberKeyword,
                Keyword::Boolean => Kind::BooleanKeyword,
                Keyword::BigInt => Kind::BigIntKeyword,
                Keyword::Symbol => Kind::SymbolKeyword,
                Keyword::Object => Kind::ObjectKeyword,
                Keyword::This => Kind::ThisType,
                Keyword::Intrinsic => Kind::IntrinsicKeyword,
            },
            // `parseTypeHeritageClauseElement`, `isValidHeritageTypeReferenceExpression`: an element of a heritage clause
            // is a type reference, unless its name has a `?.`. The class name of an `@implements` tag never has one
            // (`parseJSDocHeritageTypeReference`). The name is tested first, because the parent needs the file's table
            // of parents.
            TypeNodeKind::Ref { name, .. }
                if self.is_optional_chain(name)
                    && matches!(
                        self.parent(node).part(),
                        Some(Part::Extends | Part::Implements)
                    ) =>
            {
                Kind::ExpressionWithTypeArguments
            }
            TypeNodeKind::Ref { .. } => Kind::TypeReference,
            TypeNodeKind::StringLit(_)
            | TypeNodeKind::NumberLit(_)
            | TypeNodeKind::BigIntLit { .. }
            | TypeNodeKind::BoolLit(_) => Kind::LiteralType,
            TypeNodeKind::Template { types, .. } if types.is_empty() => Kind::LiteralType,
            TypeNodeKind::Template { .. } => Kind::TemplateLiteralType,
            TypeNodeKind::Array(_) => Kind::ArrayType,
            TypeNodeKind::Tuple(_) => Kind::TupleType,
            TypeNodeKind::Union(_) => Kind::UnionType,
            TypeNodeKind::Intersection(_) => Kind::IntersectionType,
            TypeNodeKind::Fn(f) if self[f].kind == FnKind::ConstructorType => Kind::ConstructorType,
            TypeNodeKind::Fn(_) => Kind::FunctionType,
            TypeNodeKind::Object(_) => Kind::TypeLiteral,
            TypeNodeKind::Cond { .. } => Kind::ConditionalType,
            TypeNodeKind::Infer(_) => Kind::InferType,
            TypeNodeKind::Mapped(_) => Kind::MappedType,
            TypeNodeKind::IndexedAccess { .. } => Kind::IndexedAccessType,
            TypeNodeKind::Keyof(_)
            | TypeNodeKind::Readonly(_)
            | TypeNodeKind::UniqueSymbol
            | TypeNodeKind::Unique(_) => Kind::TypeOperator,
            TypeNodeKind::JSDoc { kind, .. } => match kind {
                JSDocTypeKind::Nullable => Kind::JSDocNullableType,
                JSDocTypeKind::NonNullable => Kind::JSDocNonNullableType,
                JSDocTypeKind::Optional => Kind::JSDocOptionalType,
                JSDocTypeKind::Variadic => Kind::JSDocVariadicType,
            },
            TypeNodeKind::Typeof { .. } => Kind::TypeQuery,
            TypeNodeKind::Import { .. } => Kind::ImportType,
            TypeNodeKind::Predicate { .. } => Kind::TypePredicate,
        }
    }

    /// `GetTokenPosOfNode`: the position of its first token.
    pub fn start(&self, node: Node) -> u32 {
        match self.data(node) {
            NodeData::None | NodeData::File => 0,
            NodeData::Part(part, row) => self.start_of_part(part, row),
            NodeData::Expr(e) => start_inside_parentheses(self, e),
            NodeData::Stmt(s) => self[s].start,
            NodeData::Type(t) => self[t].pos,
            NodeData::Pat(p) => self[p].pos,
            NodeData::PatProp(p) => self[p].pos,
            NodeData::PatElem(e) => self[e].start,
            NodeData::Param(p) => self[p].pos,
            NodeData::TypeParam(p) => self[p].start,
            NodeData::Member(m) => self[m].start,
            NodeData::Prop(p) => self[p].start,
            NodeData::VarDecl(d) => self[self[d].pat].pos,
            NodeData::Case(c) => self[c].pos,
            NodeData::EnumMember(m) => self[m].pos,
            NodeData::ImportSpec(s) => self[s].start,
            NodeData::ExportSpec(s) => self[s].start,
            NodeData::TupleElem(e) => self[e].start,
            NodeData::Modifier(m) => self[m].pos,
            NodeData::Name(n) => self[n].pos(),
            NodeData::Paren(p) => self.parens[p.idx()].1,
        }
    }

    /// `SkipTrivia`. Returns 0 without the source text.
    fn token_after(&self, end: u32) -> u32 {
        match self.text.is_empty() {
            true => 0,
            false => skip_trivia(&self.text, end as usize) as u32,
        }
    }

    /// `SkipTrivia(text, node.Pos())` for a node whose first token is at `token`, the way `GetErrorRangeForNode` and
    /// `GetTextOfNode` call it: without `InJSDoc`, so it stops at the `*` before the token (`jsdoc_asterisks`), which
    /// `GetTokenPosOfNode` skips. Don't use it for an identifier, which starts at its token
    /// (`createIdentifierWithDiagnostic`).
    pub fn skip_trivia_of_node_at(&self, token: u32) -> u32 {
        let before = self.jsdoc_asterisks.partition_point(|&at| at < token);
        match before.checked_sub(1).map(|last| self.jsdoc_asterisks[last]) {
            Some(asterisk) if self.token_after(asterisk + 1) == token => asterisk,
            _ => token,
        }
    }

    /// Returns the start of the name of a `MetaProperty` whose keyword ends at `end`, or 0 if there's no dot.
    fn token_after_dot(&self, end: u32) -> u32 {
        let dot = self.token_after(end);
        match self.text.get(dot as usize) {
            Some(b'.') => self.token_after(dot + 1),
            _ => 0,
        }
    }

    /// Returns the start of a part that begins with a token the HIR doesn't store, which directly precedes its first
    /// child. Returns 0 if it has no child, or if something else precedes it.
    fn start_of_token_before_first_child(&self, node: Node, token_text: &[u8]) -> u32 {
        let mut first = Node::NONE;
        self.for_each_child(node, &mut |child| {
            first = child;
            true
        });
        match self.start(first) {
            0 => 0,
            start => start_of_token_before(&self.text, start, token_text).unwrap_or(0),
        }
    }

    /// Returns the start of a part, or 0 if the HIR doesn't record it.
    fn start_of_part(&self, part: Part, row: Node) -> u32 {
        let is_property_name = part == Part::PropertyName;
        match (part, self.data(row)) {
            (Part::Span, _) => self.start(row),
            (Part::Literal | Part::Head, NodeData::Type(t))
                if !matches!(self[t].kind, TypeNodeKind::UniqueSymbol) =>
            {
                self[t].pos
            }
            (Part::Head | Part::Keyword | Part::Opening, NodeData::Expr(e)) => self[e].pos,
            (Part::Closing, _) => self.jsx_at(row).map_or(0, |jsx| jsx.close_pos),
            // 0 if there are none.
            (Part::Attributes, _) => {
                let first = self.jsx_at(row).and_then(|jsx| jsx.attrs.iter().next());
                first.map_or(0, |first| self[first].start)
            }
            (Part::JsxExpression, NodeData::Expr(e)) => {
                jsx_expression_around(self, e).map_or(0, |braces| braces.0)
            }
            (Part::Keyword, NodeData::Type(t)) => self[t].pos,
            (Part::Namespace | Part::LocalName, _) => self.half_of_jsx_name(part, row).0,
            (Part::Qualified, NodeData::Name(mut first)) => {
                while self[first].is_qualified() {
                    first = NameId(first.0 - 1);
                }
                self[first].pos()
            }
            (Part::Base, _) => self.start(self.child(self[self.class_of(row)].extends)),
            (Part::Body, _) if self.function_of(row).is_some() => {
                let function = self.function_of(row);
                let bodies = &self.body_starts;
                match bodies.binary_search_by_key(&function.0, |body| body.0.0) {
                    Ok(at) => bodies[at].1,
                    Err(_) if self[function].kind == FnKind::StaticBlock => self[function].anchor,
                    Err(_) => 0,
                }
            }
            (Part::Body, _) => self.start_of_token_before_first_child(row.with(part), b"{"),
            (Part::Extends, _) => {
                self.start_of_token_before_first_child(row.with(part), b"extends")
            }
            (Part::Implements, _) => {
                self.start_of_token_before_first_child(row.with(part), b"implements")
            }
            (Part::NameLiteral, NodeData::PatProp(p)) => self.token_after(self[p].key_pos + 1),
            (Part::NameLiteral, _) => self.token_after(self.start(row.with(Part::Name)) + 1),
            (Part::Operand, NodeData::Type(t)) => self.token_after(self[t].pos + 1),
            // `<const>x`, `x as const`. 0 if it was reparsed from `@type {const}`.
            (Part::ConstType | Part::Name, NodeData::Expr(e))
                if matches!(self[e].kind, ExprKind::AsConst(_)) =>
            {
                let start = match self[e].kind {
                    ExprKind::AsConst(operand) if self.is_type_assertion(e, operand) => {
                        self.token_after(self[e].pos + 1)
                    }
                    _ => self[e].end.saturating_sub(b"const".len() as u32),
                };
                let rest = self.text.get(start as usize..).unwrap_or_default();
                if rest.starts_with(b"const") { start } else { 0 }
            }
            (Part::Name, NodeData::Expr(e)) => match self.checked_kind(e) {
                ExprKind::Dot { .. } => self.name_pos(e),
                ExprKind::ImportMeta | ExprKind::ImportCall { .. } => {
                    self.token_after_dot(self[e].pos + b"import".len() as u32)
                }
                ExprKind::NewTarget(_) => self.token_after_dot(self[e].pos + b"new".len() as u32),
                ExprKind::Fn(f) => self[f].name_pos,
                ExprKind::Class(c) => self[c].name_pos,
                _ => 0,
            },
            (_, NodeData::Stmt(s)) => match (part, self[s].kind) {
                (Part::Name, StmtKind::Fn(f)) => self[f].name_pos,
                (Part::Name, StmtKind::Class(c)) => self[c].name_pos,
                (Part::Name, StmtKind::Interface(i)) => self[i].name_pos,
                (Part::Name, StmtKind::TypeAlias(a)) => self[a].name_pos,
                (Part::Name, StmtKind::Enum(e)) => self[e].name_pos,
                (Part::Name, StmtKind::Module(m)) => self[m].name_pos,
                (Part::Name, StmtKind::ImportEquals(i)) => self[i].name_pos,
                (Part::Name, StmtKind::Import(i)) => self[i].default_pos,
                // `export as namespace N`
                (Part::Name, StmtKind::ExportAsNamespace(_)) => {
                    (0..self.stmt_modifiers(s).len() + 3).fold(self[s].start, |at, _| {
                        let rest = self.text.get(at as usize..).unwrap_or_default();
                        let word = rest.iter().take_while(|b| b.is_ascii_alphabetic()).count();
                        self.token_after(at + word as u32)
                    })
                }
                (Part::ImportClause, StmtKind::Import(i)) => self[i].clause_start,
                (Part::NamedBindings, StmtKind::Import(i)) if self[i].namespace.is_some() => {
                    self[i].namespace_start
                }
                (Part::BindingsName, StmtKind::Import(i)) => self[i].namespace_pos,
                (Part::ExportClause, StmtKind::ExportStar { star_pos, .. }) => star_pos,
                (Part::BindingsName, StmtKind::ExportStar { alias_pos, .. }) => alias_pos,
                (Part::NamedBindings | Part::ExportClause, _) => {
                    self.start_of_token_before_first_child(row.with(part), b"{")
                }
                (Part::DeclarationList, StmtKind::Var(declarations)) => {
                    let list = row.with(part);
                    match declarations.iter().next().map(|first| self[first].kind) {
                        None => 0,
                        Some(VarKind::Var) => self.start_of_token_before_first_child(list, b"var"),
                        Some(VarKind::Let) => self.start_of_token_before_first_child(list, b"let"),
                        Some(VarKind::Const) => {
                            self.start_of_token_before_first_child(list, b"const")
                        }
                        Some(VarKind::Using) => {
                            self.start_of_token_before_first_child(list, b"using")
                        }
                        Some(VarKind::AwaitUsing) => {
                            let using = self.start_of_token_before_first_child(list, b"using");
                            start_of_token_before(&self.text, using, b"await").unwrap_or(0)
                        }
                    }
                }
                (Part::CatchClause, StmtKind::Try { block, .. }) => {
                    self.token_after(self[block].loc.end)
                }
                (Part::Label, StmtKind::Labeled { .. }) => self[s].start,
                (Part::Label, StmtKind::Break(_)) => {
                    self.token_after(self[s].start + b"break".len() as u32)
                }
                (Part::Label, StmtKind::Continue(_)) => {
                    self.token_after(self[s].start + b"continue".len() as u32)
                }
                _ => 0,
            },
            (Part::Name, NodeData::Member(m)) => self[m].name_pos,
            (Part::Name, NodeData::Prop(p)) => self[p].pos,
            (Part::PropertyName, NodeData::PatProp(p)) => self[p].key_pos,
            (Part::Name, NodeData::EnumMember(m)) => self[m].pos,
            (Part::Name, NodeData::TypeParam(p)) => self[p].pos,
            (Part::Name, NodeData::TupleElem(e)) if self[e].is_rest() => {
                self.token_after(self[e].start + b"...".len() as u32)
            }
            (Part::Name, NodeData::TupleElem(e)) => self[e].start,
            (Part::Name, NodeData::Type(t)) => match self[t].kind {
                TypeNodeKind::Predicate { asserts: true, .. } => {
                    self.token_after(self[t].pos + b"asserts".len() as u32)
                }
                _ => self[t].pos,
            },
            (_, NodeData::ImportSpec(s)) if is_property_name => self[s].imported_pos,
            (_, NodeData::ImportSpec(s)) => self[s].pos,
            (_, NodeData::ExportSpec(s)) if is_property_name => self[s].local_pos,
            (_, NodeData::ExportSpec(s)) => self[s].pos,
            _ => 0,
        }
    }
}

// ───────────────────────────── ast.go: accessors ─────────────────────────────

impl File<'_> {
    /// Returns the node that represents the expression `e` in its parent.
    #[inline]
    pub fn child(&self, e: ExprId) -> Node {
        e.to_child(self)
    }

    /// `node.Expression()`
    pub fn expression(&self, node: Node) -> Node {
        match self.data(node) {
            NodeData::Expr(e) => match self.checked_kind(e) {
                ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => self.child(obj),
                ExprKind::Call(c) | ExprKind::New(c) => self.child(self[c].callee),
                ExprKind::Unary { operand: e, .. }
                | ExprKind::Spread(e)
                | ExprKind::Await(e)
                | ExprKind::AsConst(e)
                | ExprKind::NonNull(e)
                | ExprKind::Yield { value: e, .. }
                | ExprKind::As { expr: e, .. }
                | ExprKind::Satisfies { expr: e, .. }
                | ExprKind::Instantiation { expr: e, .. } => self.child(e),
                _ => Node::NONE,
            },
            NodeData::Stmt(s) => match self[s].kind {
                StmtKind::Expr(e)
                | StmtKind::Directive { expr: e, .. }
                | StmtKind::Return(e)
                | StmtKind::Throw(e)
                | StmtKind::ExportDefault(e)
                | StmtKind::ExportAssign(e)
                | StmtKind::If { test: e, .. }
                | StmtKind::While { test: e, .. }
                | StmtKind::DoWhile { test: e, .. }
                | StmtKind::ForIn { expr: e, .. }
                | StmtKind::ForOf { expr: e, .. }
                | StmtKind::With { object: e, .. }
                | StmtKind::Switch { expr: e, .. } => self.child(e),
                _ => Node::NONE,
            },
            NodeData::Type(t) => match self[t].kind {
                TypeNodeKind::Heritage { expr, .. } => self.child(expr),
                _ => Node::NONE,
            },
            NodeData::Case(c) => self.child(self[c].test),
            NodeData::Prop(p) if self[p].kind == PropKind::Spread => self.child(self[p].value),
            NodeData::Modifier(m) => match self[m].kind {
                ModifierKind::Decorator(e) => self.child(e),
                ModifierKind::Keyword(_) => Node::NONE,
            },
            // Their content: the next level of parentheses, or the expression.
            NodeData::Paren(p) => match (self.parens[p.idx()].0, p.0.checked_sub(1)) {
                (e, Some(inner)) if self.parens[inner as usize].0 == e => ParenId(inner).row(self),
                (e, _) => self.node(e),
            },
            NodeData::Part(Part::Span, row) => match self.data(row) {
                NodeData::Expr(e) => self.child(e),
                _ => Node::NONE,
            },
            NodeData::Part(Part::Base, row) => self.child(self[self.class_of(row)].extends),
            NodeData::Part(Part::Name | Part::PropertyName, row) => match self.key_of(row) {
                (PropKey::Computed(e), _) => self.child(e),
                (_, NameKind::ComputedString | NameKind::ComputedNumber) => {
                    row.with(Part::NameLiteral)
                }
                _ => Node::NONE,
            },
            _ => Node::NONE,
        }
    }

    /// `node.Initializer()`
    pub fn initializer(&self, node: Node) -> Node {
        match self.data(node) {
            NodeData::VarDecl(d) => self.child(self[d].init),
            NodeData::Param(p) => self.child(self[p].default),
            NodeData::PatProp(p) => self.child(self[p].default),
            NodeData::PatElem(e) => self.child(self[e].default),
            NodeData::Member(m) => self.child(self[m].init),
            NodeData::EnumMember(m) => self.child(self[m].init),
            NodeData::Prop(p) if self[p].kind == PropKind::Init => self.child(self[p].value),
            _ => Node::NONE,
        }
    }

    /// `node.Type()`
    pub fn type_node(&self, node: Node) -> Node {
        if let Some(function) = self.fns.get(self.function_of(node).idx()) {
            return self.node(function.ret);
        }
        self.node(match self.data(node) {
            NodeData::VarDecl(d) => self[d].ty,
            NodeData::Param(p) => self[p].ty,
            NodeData::Member(m) => self[m].ty,
            NodeData::TupleElem(e) => self[e].ty,
            NodeData::Stmt(s) => match self[s].kind {
                StmtKind::TypeAlias(a) => self[a].ty,
                _ => TypeNodeId::NONE,
            },
            NodeData::Expr(e) => match self[e].kind {
                ExprKind::As { ty, .. } | ExprKind::Satisfies { ty, .. } => ty,
                _ => TypeNodeId::NONE,
            },
            NodeData::Type(t) => match self[t].kind {
                TypeNodeKind::Keyof(ty)
                | TypeNodeKind::Readonly(ty)
                | TypeNodeKind::Unique(ty)
                | TypeNodeKind::JSDoc { ty, .. }
                | TypeNodeKind::Predicate { ty, .. } => ty,
                TypeNodeKind::Mapped(m) => self[m].ty,
                _ => TypeNodeId::NONE,
            },
            _ => TypeNodeId::NONE,
        })
    }

    /// `node.Body()`
    pub fn body(&self, node: Node) -> Node {
        match self.fns.get(self.function_of(node).idx()).map(|f| f.body) {
            Some(FnBody::Block(_)) => node.with(Part::Body),
            Some(FnBody::Expr(e)) => self.child(e),
            Some(FnBody::None) => Node::NONE,
            None => match self.data(node) {
                NodeData::Stmt(s) => match self[s].kind {
                    StmtKind::Module(m) => match self.nested_namespace(m) {
                        Some(nested) => self.node(nested),
                        None if self[m].has_body => node.with(Part::Body),
                        None => Node::NONE,
                    },
                    _ => Node::NONE,
                },
                _ => Node::NONE,
            },
        }
    }

    /// `node.ModifierFlags()`, plus the other [`Flags`] of a declaration.
    pub fn flags(&self, node: Node) -> Flags {
        match self.data(node) {
            NodeData::Expr(e) => match self[e].kind {
                ExprKind::Fn(f) => self[f].flags,
                ExprKind::Class(c) => self[c].flags,
                ExprKind::Assign { .. } => self.jsdoc_modifiers_of(e),
                _ => Flags::empty(),
            },
            NodeData::Type(_) | NodeData::Prop(_) => {
                let function = self.fns.get(self.function_of(node).idx());
                function.map_or(Flags::empty(), |function| function.flags)
            }
            NodeData::Stmt(s) => self.flags_of_statement(s),
            NodeData::VarDecl(d) => self[d].flags,
            NodeData::Param(p) => self[p].flags,
            NodeData::TypeParam(p) => self[p].flags,
            NodeData::Member(m) => self[m].flags,
            _ => Flags::empty(),
        }
    }

    #[inline]
    fn flags_of_statement(&self, s: StmtId) -> Flags {
        match self[s].kind {
            StmtKind::Var(declarations) => declarations
                .iter()
                .next()
                .map_or(Flags::empty(), |d| self[d].flags),
            StmtKind::Fn(f) => self[f].flags,
            StmtKind::Class(c) => self[c].flags,
            StmtKind::Interface(i) => self[i].flags,
            StmtKind::TypeAlias(a) => self[a].flags,
            StmtKind::Enum(e) => self[e].flags,
            StmtKind::Module(m) => self[m].flags,
            StmtKind::ImportEquals(i) => self[i].flags,
            _ => self.modifiers_to_flags(self.stmt_modifiers(s)),
        }
    }
}

/// Ranges of a file, for answering by position a question that would otherwise require walking up the parents.
pub struct RangeSet<R = Vec<TextRange>>(R);

impl RangeSet {
    /// Nested or overlapping ranges are merged.
    pub fn new(ranges: impl Iterator<Item = TextRange>) -> RangeSet {
        let mut ranges: Vec<TextRange> = ranges.collect();
        ranges.shared_sort_unstable_by_key(|range| range.pos);
        ranges.dedup_by(|next, retained| {
            let overlaps = next.pos < retained.end;
            retained.end = if overlaps {
                retained.end.max(next.end)
            } else {
                retained.end
            };
            overlaps
        });
        RangeSet(ranges)
    }

    pub fn into_boxed(self) -> RangeSet<Box<[TextRange]>> {
        RangeSet(self.0.into())
    }
}

impl<R: std::ops::Deref<Target = [TextRange]>> RangeSet<R> {
    #[inline]
    pub fn contain(&self, pos: u32) -> bool {
        let after = self.0.partition_point(|range| range.pos <= pos);
        after > 0 && pos < self.0[after - 1].end
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

// ───────────────────────────── ast/utilities.go ─────────────────────────────

impl Kind {
    /// `IsClassElement`
    #[inline]
    pub fn is_class_element(self) -> bool {
        use Kind::*;
        matches!(
            self,
            Constructor
                | PropertyDeclaration
                | MethodDeclaration
                | GetAccessor
                | SetAccessor
                | IndexSignature
                | ClassStaticBlockDeclaration
                | SemicolonClassElement
        )
    }

    /// `IsAccessExpression`
    pub fn is_access_expression(self) -> bool {
        matches!(
            self,
            Kind::PropertyAccessExpression | Kind::ElementAccessExpression
        )
    }
}

impl File<'_> {
    /// `FindAncestorKind`
    pub fn find_ancestor_kind(&self, node: Node, kind: Kind) -> Node {
        self.find_ancestor(node, |n| self.kind(n) == kind)
    }

    /// `FindAncestorOrQuit`. `Break(true)` is `FindAncestorTrue` and `Break(false)` is `FindAncestorQuit`.
    pub fn find_ancestor_or_quit(
        &self,
        mut node: Node,
        mut callback: impl FnMut(Node) -> ControlFlow<bool>,
    ) -> Node {
        while node.is_some() {
            match callback(node) {
                ControlFlow::Break(true) => return node,
                ControlFlow::Break(false) => return Node::NONE,
                ControlFlow::Continue(()) => node = self.parent(node),
            }
        }
        Node::NONE
    }

    /// Every `Identifier` whose text is one of `Atom::is_keyword_identifier`, in source order. Of the ones for which
    /// `is_identifier_name` is true, only some are included.
    pub fn keyword_identifiers(&self) -> &[Node] {
        self.lazy.cells.keyword_identifiers.get_or_init(|| {
            let mut positions: Vec<u32> = self.keyword_identifier_positions.to_vec();
            if positions.is_empty() {
                return Box::default();
            }
            positions.shared_sort_unstable();
            positions.dedup();
            let mut found = Vec::new();
            let mut children = Vec::new();
            let count_before = |end: u32| positions.partition_point(|&position| position < end);
            let written = match self.known_evaluations.is_empty() {
                true => positions.len(),
                false => count_before(self.written_text_end()),
            };
            // Descend from the file, for each position at each level into the last child that doesn't start after it.
            let mut entered = vec![(Node::FILE, 0..written)];
            // The texts follow the file, and their functions the arguments of calls in it.
            for evaluation in self.known_evaluations.iter() {
                let within = count_before(evaluation.start)..count_before(evaluation.end);
                if !within.is_empty() {
                    // In TypeScript, a type that is written nowhere is beside the function.
                    let function = self.skip_type_assertions(evaluation.function);
                    entered.push((self.node(function), within));
                }
            }
            while let Some((node, leading_here)) = entered.pop() {
                children.clear();
                self.for_each_child(node, &mut |child| {
                    let start = self.start(child);
                    if self.text(child).is_keyword_identifier()
                        && self.kind(child) == Kind::Identifier
                    {
                        found.push((start, child));
                    }
                    children.push((start, child));
                    false
                });
                if !children.is_sorted_by_key(|&(start, _)| start) {
                    children.shared_sort_by_key(|&(start, _)| start);
                }
                let count_before = |from: usize, start: u32| {
                    positions[from..leading_here.end].partition_point(|&position| position < start)
                };
                let mut from = match children.first() {
                    Some(&(start, _)) => {
                        leading_here.start + count_before(leading_here.start, start)
                    }
                    None => leading_here.end,
                };
                for (index, &(_, child)) in children.iter().enumerate() {
                    if from == leading_here.end {
                        break;
                    }
                    let end = match children.get(index + 1) {
                        Some(&(next_start, _)) => from + count_before(from, next_start),
                        None => leading_here.end,
                    };
                    if from < end {
                        entered.push((child, from..end));
                    }
                    from = end;
                }
            }
            found.shared_sort_unstable();
            found.dedup();
            found.into_iter().map(|(_, node)| node).collect()
        })
    }

    /// `IsPrologueDirective`
    fn is_prologue_directive(&self, node: Node) -> bool {
        self.kind_uncached(node) == Kind::ExpressionStatement
            && self.kind_uncached(self.expression(node)) == Kind::StringLiteral
    }

    /// `FindUseStrictPrologue`
    pub fn find_use_strict_prologue(&self, statements: IdList<StmtId>) -> StmtId {
        // In a file that is compiled types may follow the string, and stand in front of the statement.
        let mut directives = self.directives(statements);
        if let Some((statement, _)) = directives.find(|it| it.1 == known::use_strict) {
            return statement;
        }
        for statement in self.ids(statements) {
            let node = self.node(statement);
            if !self.is_prologue_directive(node) {
                break;
            }
            // `isUseStrictPrologueDirective`
            let start = self.start(self.expression(node)) as usize;
            if let Some(b"\"use strict\"" | b"'use strict'") = self.text.get(start..start + 12) {
                return statement;
            }
        }
        StmtId::NONE
    }

    /// `NodeIsMissing`: an identifier the parser synthesized where it found none.
    pub fn is_missing(&self, node: Node) -> bool {
        self.kind(node) == Kind::Identifier
            && match self.data(node) {
                NodeData::Expr(e) => {
                    matches!(
                        self[e].kind,
                        ExprKind::Missing | ExprKind::Ident(known::empty)
                    )
                }
                NodeData::Part(part @ (Part::Namespace | Part::LocalName), row) => {
                    self.half_of_jsx_name(part, row).1
                }
                _ => self.text(node) == known::empty,
            }
    }

    /// `IsExpressionNode`
    #[rustfmt::skip]
    pub fn is_expression_node(&self, mut node: Node) -> bool {
        use Kind::*;
        match self.kind(node) {
            SuperKeyword | NullKeyword | TrueKeyword | FalseKeyword | RegularExpressionLiteral
            | ArrayLiteralExpression | ObjectLiteralExpression | PropertyAccessExpression
            | ElementAccessExpression | CallExpression | NewExpression | TaggedTemplateExpression
            | AsExpression | TypeAssertionExpression | SatisfiesExpression | NonNullExpression
            | ParenthesizedExpression | FunctionExpression | ClassExpression | ArrowFunction
            | VoidExpression | DeleteExpression | TypeOfExpression | PrefixUnaryExpression
            | PostfixUnaryExpression | BinaryExpression | ConditionalExpression | SpreadElement
            | TemplateExpression | OmittedExpression | JsxElement | JsxSelfClosingElement | JsxFragment
            | YieldExpression | AwaitExpression => true,
            // "`import.defer` in `import.defer(...)` is not an expression"
            MetaProperty => node.part() != Some(Part::Keyword),
            ExpressionWithTypeArguments => self.kind(self.parent(node)) != HeritageClause,
            QualifiedName => {
                while self.kind(self.parent(node)) == QualifiedName {
                    node = self.parent(node);
                }
                self.kind(self.parent(node)) == TypeQuery || self.is_jsx_tag_name(node)
            }
            PrivateIdentifier => matches!(self.data(self.parent(node)), NodeData::Expr(parent)
                if matches!(self[parent].kind, ExprKind::Binary { op: BinOp::In, left, .. } if self.child(left) == node)),
            Identifier if self.kind(self.parent(node)) == TypeQuery || self.is_jsx_tag_name(node) => true,
            Identifier | NumericLiteral | BigIntLiteral | StringLiteral | NoSubstitutionTemplateLiteral
            | ThisKeyword => self.is_in_expression_context(node),
            _ => false,
        }
    }

    /// `IsJsxTagName`
    pub fn is_jsx_tag_name(&self, node: Node) -> bool {
        let parent = self.parent(node);
        let mut first = Node::NONE;
        matches!(
            self.kind(parent),
            Kind::JsxOpeningElement | Kind::JsxClosingElement | Kind::JsxSelfClosingElement
        ) && {
            self.for_each_child(parent, &mut |child| {
                first = child;
                true
            });
            first == node
        }
    }

    /// `IsInExpressionContext`
    #[rustfmt::skip]
    pub fn is_in_expression_context(&self, node: Node) -> bool {
        use Kind::*;
        let parent = self.parent(node);
        match self.kind(parent) {
            VariableDeclaration | Parameter | PropertyDeclaration | PropertySignature | EnumMember
            | PropertyAssignment | BindingElement => self.initializer(parent) == node,
            ExpressionStatement | IfStatement | DoStatement | WhileStatement | ReturnStatement
            | WithStatement | SwitchStatement | CaseClause | DefaultClause | ThrowStatement
            | TypeAssertionExpression | AsExpression | TemplateSpan | ComputedPropertyName
            | SatisfiesExpression => self.expression(parent) == node,
            // Everything in the head except a `VariableDeclarationList`.
            ForStatement | ForInStatement | ForOfStatement => {
                matches!(self.data(node), NodeData::Expr(_) | NodeData::Paren(_))
            }
            Decorator | JsxExpression | JsxSpreadAttribute | SpreadAssignment => true,
            ExpressionWithTypeArguments => {
                self.expression(parent) == node
                    && !self.is_part_of_type_expression_with_type_arguments(parent)
            }
            // `Class::other_extends`, which have no `ExpressionWithTypeArguments` around them.
            HeritageClause => matches!(self.data(node), NodeData::Expr(_)),
            ShorthandPropertyAssignment => self.name(parent) != node,
            _ => self.is_expression_node(parent),
        }
    }

    /// `isPartOfTypeExpressionWithTypeArguments`
    fn is_part_of_type_expression_with_type_arguments(&self, node: Node) -> bool {
        let parent = self.parent(node);
        self.kind(parent) == Kind::HeritageClause
            && (!self.kind(self.parent(parent)).is_class_like()
                || parent.part() == Some(Part::Implements))
    }

    /// `IsPartOfTypeNode`
    pub fn is_part_of_type_node(&self, node: Node) -> bool {
        use Kind::*;
        match self.kind(node) {
            kind if is_in_type_node_range(kind) => true,
            AnyKeyword | UnknownKeyword | NumberKeyword | BigIntKeyword | StringKeyword
            | BooleanKeyword | SymbolKeyword | ObjectKeyword | UndefinedKeyword | NullKeyword
            | NeverKeyword => true,
            VoidKeyword => self.kind(self.parent(node)) != VoidExpression,
            ExpressionWithTypeArguments => {
                self.is_part_of_type_expression_with_type_arguments(node)
            }
            TypeParameter => matches!(self.kind(self.parent(node)), MappedType | InferType),
            Identifier => {
                let parent = self.parent(node);
                let is_right_side =
                    matches!(self.kind(parent), QualifiedName | PropertyAccessExpression)
                        && self.name(parent) == node;
                self.is_part_of_type_node_in_parent(if is_right_side { parent } else { node })
            }
            QualifiedName | PropertyAccessExpression | ThisKeyword => {
                self.is_part_of_type_node_in_parent(node)
            }
            _ => false,
        }
    }

    /// `isPartOfTypeNodeInParent`
    fn is_part_of_type_node_in_parent(&self, node: Node) -> bool {
        use Kind::*;
        let parent = self.parent(node);
        match self.kind(parent) {
            TypeQuery => false,
            ImportType => !matches!(self.data(parent), NodeData::Type(t)
                if matches!(self[t].kind, TypeNodeKind::Import { is_typeof: true, .. })),
            kind if is_in_type_node_range(kind) => true,
            ExpressionWithTypeArguments => {
                self.is_part_of_type_expression_with_type_arguments(parent)
            }
            TypeParameter => matches!(self.data(parent), NodeData::TypeParam(p)
                if self.node(self[p].constraint) == node),
            VariableDeclaration
            | Parameter
            | PropertyDeclaration
            | PropertySignature
            | FunctionDeclaration
            | FunctionExpression
            | ArrowFunction
            | Constructor
            | MethodDeclaration
            | MethodSignature
            | GetAccessor
            | SetAccessor
            | CallSignature
            | ConstructSignature
            | IndexSignature
            | TypeAssertionExpression => self.type_node(parent) == node,
            CallExpression | NewExpression | TaggedTemplateExpression => match self.data(parent) {
                NodeData::Expr(e) => match self[e].kind {
                    ExprKind::Call(c) | ExprKind::New(c) | ExprKind::TaggedTemplate(c) => self
                        .ids(self.list_at(self[c].type_args))
                        .any(|argument| self.node(argument) == node),
                    _ => false,
                },
                _ => false,
            },
            _ => false,
        }
    }

    /// `IsDeclarationName`
    pub fn is_declaration_name(&self, name: Node) -> bool {
        let parent = self.parent(name);
        !matches!(
            self.kind(name),
            Kind::SourceFile | Kind::ObjectBindingPattern | Kind::ArrayBindingPattern
        ) && self.kind(parent).is_declaration()
            && self.name(parent) == name
    }

    /// `IsIdentifierName`
    pub fn is_identifier_name(&self, node: Node) -> bool {
        let parent = self.parent(node);
        match self.kind(parent) {
            Kind::PropertyDeclaration
            | Kind::PropertySignature
            | Kind::MethodDeclaration
            | Kind::MethodSignature
            | Kind::GetAccessor
            | Kind::SetAccessor
            | Kind::EnumMember
            | Kind::PropertyAssignment
            | Kind::PropertyAccessExpression
            | Kind::QualifiedName => self.name(parent) == node,
            Kind::BindingElement | Kind::ImportSpecifier => self.property_name(parent) == node,
            Kind::ExportSpecifier
            | Kind::JsxAttribute
            | Kind::JsxSelfClosingElement
            | Kind::JsxOpeningElement
            | Kind::JsxClosingElement => true,
            _ => false,
        }
    }

    /// True if `node` is an expression other than a function or a class. Most steps of a walk up to a container are
    /// over such a node, and this is cheaper than `kind`.
    #[inline]
    pub fn is_plain_expression(&self, node: Node) -> bool {
        let bases = &self.bases.0;
        node.0.wrapping_sub(bases[0]) < bases[1] - bases[0]
            && !matches!(
                self[ExprId(node.0 - bases[0])].kind,
                ExprKind::Fn(_) | ExprKind::Class(_)
            )
    }

    /// `GetContainingClass`
    pub fn get_containing_class(&self, node: Node) -> Node {
        self.find_ancestor(self.parent(node), |n| {
            !self.is_plain_expression(n) && self.kind(n).is_class_like()
        })
    }

    /// `getContainingClassExcludingClassDecorators`
    pub fn get_containing_class_excluding_class_decorators(&self, node: Node) -> Node {
        let decorator = self.find_ancestor_or_quit(self.parent(node), |n| match self.kind(n) {
            kind if kind.is_class_like() => ControlFlow::Break(false),
            Kind::Decorator => ControlFlow::Break(true),
            _ => ControlFlow::Continue(()),
        });
        if decorator.is_none() {
            self.get_containing_class(node)
        } else if self.kind(self.parent(decorator)).is_class_like() {
            self.get_containing_class(self.parent(decorator))
        } else {
            self.get_containing_class(decorator)
        }
    }

    /// `GetContainingFunction`
    pub fn get_containing_function(&self, node: Node) -> Node {
        self.find_ancestor(self.parent(node), |n| self.kind(n).is_function_like())
    }

    /// `getContainingFunctionOrClassStaticBlock`
    pub fn get_containing_function_or_class_static_block(&self, node: Node) -> Node {
        self.find_ancestor(self.parent(node), |n| {
            let kind = self.kind(n);
            kind.is_function_like() || kind == Kind::ClassStaticBlockDeclaration
        })
    }

    /// `GetEnclosingBlockScopeContainer`
    pub fn get_enclosing_block_scope_container(&self, node: Node) -> Node {
        self.find_ancestor(self.parent(node), |current| self.is_block_scope(current))
    }

    /// `IsBlockScope(node, node.Parent)`
    pub fn is_block_scope(&self, node: Node) -> bool {
        use Kind::*;
        match self.kind(node) {
            SourceFile
            | CaseBlock
            | CatchClause
            | ModuleDeclaration
            | ForStatement
            | ForInStatement
            | ForOfStatement
            | Constructor
            | MethodDeclaration
            | GetAccessor
            | SetAccessor
            | FunctionDeclaration
            | FunctionExpression
            | ArrowFunction
            | PropertyDeclaration
            | ClassStaticBlockDeclaration => true,
            // `IsFunctionLikeOrClassStaticBlockDeclaration`
            Block => {
                let parent = self.kind(self.parent(node));
                !parent.is_function_like() && parent != ClassStaticBlockDeclaration
            }
            _ => false,
        }
    }

    /// `GetThisContainer`, including neither arrow functions nor the computed property names of classes.
    #[inline]
    pub fn get_this_container(&self, node: Node) -> Node {
        self.get_this_container_ex(
            node,
            IncludeArrowFunctions::No,
            IncludeClassComputedPropertyName::No,
        )
    }

    /// `GetThisContainer`
    pub fn get_this_container_ex(
        &self,
        node: Node,
        include_arrow_functions: IncludeArrowFunctions,
        include_class_computed_property_name: IncludeClassComputedPropertyName,
    ) -> Node {
        self.this_container_from(
            self.parent(node),
            include_arrow_functions,
            include_class_computed_property_name,
        )
    }

    /// `GetThisContainer` for a direct child of `node`.
    pub fn this_container_from(
        &self,
        mut node: Node,
        include_arrow_functions: IncludeArrowFunctions,
        include_class_computed_property_name: IncludeClassComputedPropertyName,
    ) -> Node {
        loop {
            let step = self.this_container_or_node_around(
                node,
                include_arrow_functions,
                include_class_computed_property_name,
            );
            node = match step {
                ControlFlow::Continue(around) => around,
                ControlFlow::Break(container) => return container,
            };
        }
    }

    /// One step of `this_container_from`: breaks with the container if `node` is it, and else continues with the node to
    /// look at next.
    #[inline]
    pub fn this_container_or_node_around(
        &self,
        mut node: Node,
        include_arrow_functions: IncludeArrowFunctions,
        include_class_computed_property_name: IncludeClassComputedPropertyName,
    ) -> ControlFlow<Node, Node> {
        use Kind::*;
        if self.is_plain_expression(node) {
            return ControlFlow::Continue(self.parent(node));
        }
        match self.kind(node) {
            Unknown => return ControlFlow::Break(Node::NONE),
            ComputedPropertyName => {
                let class = self.parent(self.parent(node));
                if include_class_computed_property_name == IncludeClassComputedPropertyName::Yes
                    && self.kind(class).is_class_like()
                {
                    return ControlFlow::Break(node);
                }
                node = class;
            }
            Decorator => {
                let parent = self.parent(node);
                if self.kind(parent) == Parameter
                    && self.kind(self.parent(parent)).is_class_element()
                {
                    node = self.parent(parent);
                } else if self.kind(parent).is_class_element() {
                    node = parent;
                }
            }
            ArrowFunction if include_arrow_functions == IncludeArrowFunctions::Yes => {
                return ControlFlow::Break(node);
            }
            FunctionDeclaration
            | FunctionExpression
            | ModuleDeclaration
            | ClassStaticBlockDeclaration
            | PropertyDeclaration
            | PropertySignature
            | MethodDeclaration
            | MethodSignature
            | Constructor
            | GetAccessor
            | SetAccessor
            | CallSignature
            | ConstructSignature
            | IndexSignature
            | EnumDeclaration
            | SourceFile => return ControlFlow::Break(node),
            _ => {}
        }
        ControlFlow::Continue(self.parent(node))
    }

    /// `GetNewTargetContainer`
    pub fn get_new_target_container(&self, node: Node) -> Node {
        let container = self.get_this_container(node);
        match self.kind(container) {
            Kind::Constructor | Kind::FunctionDeclaration | Kind::FunctionExpression => container,
            _ => Node::NONE,
        }
    }

    /// `IsInTopLevelContext`
    pub fn is_in_top_level_context(&self, mut node: Node) -> bool {
        let parent = self.parent(node);
        if matches!(
            self.kind(parent),
            Kind::ClassDeclaration | Kind::FunctionDeclaration
        ) && self.name(parent) == node
        {
            node = parent;
        }
        let container = self.get_this_container_ex(
            node,
            IncludeArrowFunctions::Yes,
            IncludeClassComputedPropertyName::No,
        );
        container == Node::FILE
    }

    /// `isInParameterInitializerBeforeContainingFunction`
    pub fn is_in_parameter_initializer_before_containing_function(&self, mut node: Node) -> bool {
        let mut in_binding_initializer = false;
        loop {
            let parent = self.parent(node);
            if self.is_plain_expression(parent) {
                node = parent;
                continue;
            }
            let kind = self.kind(parent);
            if parent.is_none() || kind.is_function_like() {
                return false;
            }
            let is_initializer = || self.initializer(parent) == node;
            if kind == Kind::Parameter && (in_binding_initializer || is_initializer()) {
                return true;
            }
            in_binding_initializer |= kind == Kind::BindingElement && is_initializer();
            node = parent;
        }
    }

    /// Whether `node` is part of the parameters of an arrow function, and not of the body of a function in them.
    pub fn is_in_parameters_of_arrow_function(&self, node: Node) -> bool {
        let (mut below, mut above) = (node, self.parent(node));
        loop {
            let kind = self.kind(above);
            match kind {
                Kind::SourceFile | Kind::Unknown => return false,
                Kind::ArrowFunction => return self.kind(below) == Kind::Parameter,
                _ if kind.is_function_like() && self.kind(below) == Kind::Block => return false,
                _ => (below, above) = (above, self.parent(above)),
            }
        }
    }

    /// Whether `node` is part of a parameter's decorator, and not of the body of a function in it.
    pub fn is_in_decorator_of_parameter(&self, node: Node) -> bool {
        let (mut below, mut above) = (node, self.parent(node));
        loop {
            let kind = self.kind(above);
            match (kind, self.kind(below)) {
                (Kind::SourceFile | Kind::Unknown, _) => return false,
                (Kind::Parameter, Kind::Decorator) => return true,
                (_, Kind::Block) if kind.is_function_like() => return false,
                _ => (below, above) = (above, self.parent(above)),
            }
        }
    }

    /// `GetRootDeclaration`
    pub fn get_root_declaration(&self, mut node: Node) -> Node {
        while self.kind(node) == Kind::BindingElement {
            node = self.parent(self.parent(node));
        }
        node
    }

    /// `GetImmediatelyInvokedFunctionExpression`
    pub fn get_immediately_invoked_function_expression(&self, function: Node) -> Node {
        if !matches!(
            self.kind(function),
            Kind::FunctionExpression | Kind::ArrowFunction
        ) {
            return Node::NONE;
        }
        let (mut previous, mut parent) = (function, self.parent(function));
        while self.kind(parent) == Kind::ParenthesizedExpression {
            (previous, parent) = (parent, self.parent(parent));
        }
        if self.kind(parent) == Kind::CallExpression && self.expression(parent) == previous {
            parent
        } else {
            Node::NONE
        }
    }

    /// `IsStatic`
    pub fn is_static(&self, node: Node) -> bool {
        let kind = self.kind(node);
        kind.is_class_element() && self.flags(node).contains(Flags::STATIC)
            || kind == Kind::ClassStaticBlockDeclaration
    }

    /// The side that `is_static` puts `node` on.
    pub fn class_side(&self, node: Node) -> ClassSide {
        match self.is_static(node) {
            true => ClassSide::Static,
            false => ClassSide::Instance,
        }
    }

    /// `IsParameterPropertyDeclaration(node, node.Parent)`
    pub fn is_parameter_property_declaration(&self, node: Node) -> bool {
        matches!(self.data(node), NodeData::Param(p) if self[p].flags.contains(Flags::PARAMETER_PROPERTY))
            && self.kind(self.parent(node)) == Kind::Constructor
    }

    /// `IsBlockOrCatchScoped`
    pub fn is_block_or_catch_scoped(&self, declaration: Node) -> bool {
        match self.data(self.get_root_declaration(declaration)) {
            NodeData::VarDecl(d) => self[d].kind != VarKind::Var,
            _ => false,
        }
    }

    /// `node.Flags&NodeFlagsAmbient != 0`. An ambient node makes all its descendants ambient, except its own decorators
    /// and modifiers, which the parser has already parsed by the time it knows the node is ambient.
    pub fn is_ambient(&self, mut node: Node) -> bool {
        if self.kind == FileKind::Declaration {
            return true;
        }
        if !self.has_ambient_nodes()
            || self.ambient_ranges_hold_every_ambient_node()
                && !self.ambient_or_type_ranges().contain(self.start(node))
        {
            return false;
        }
        let mut is_modifier = false;
        while node.is_some() {
            if !is_modifier && self.flags(node).contains(Flags::AMBIENT) {
                return true;
            }
            is_modifier = matches!(self.data(node), NodeData::Modifier(_));
            node = self.parent(node);
        }
        false
    }

    /// `is_ambient(node.Parent)`. In most files nothing is ambient, so the parents aren't asked for.
    pub fn is_parent_ambient(&self, node: Node) -> bool {
        (self.kind == FileKind::Declaration || self.has_ambient_nodes())
            && self.is_ambient(self.parent(node))
    }

    fn ambient_ranges_hold_every_ambient_node(&self) -> bool {
        let cell = &self.lazy.cells.ambient_ranges_hold_every_ambient_node;
        *cell.get_or_init(|| {
            let ranges = self.ambient_or_type_ranges();
            let lies_outside =
                |flags: Flags, pos: u32| flags.contains(Flags::AMBIENT) && !ranges.contain(pos);
            !self.params.iter().any(|it| lies_outside(it.flags, it.pos))
                && !(self.type_params.iter()).any(|it| lies_outside(it.flags, it.start))
                && !self.fns.iter().any(|it| lies_outside(it.flags, it.start))
                && !self
                    .classes
                    .iter()
                    .any(|it| lies_outside(it.flags, it.start))
                && !self
                    .var_decls
                    .iter()
                    .any(|it| lies_outside(it.flags, it.loc.pos))
                && !self
                    .modifiers
                    .iter()
                    .any(|it| lies_outside(it.kind.flag(), it.pos))
        })
    }

    fn has_ambient_nodes(&self) -> bool {
        *self.lazy.cells.has_ambient_nodes.get_or_init(|| {
            let is_ambient = |flags: Flags| flags.contains(Flags::AMBIENT);
            self.fns.iter().any(|it| is_ambient(it.flags))
                || self.classes.iter().any(|it| is_ambient(it.flags))
                || self.var_decls.iter().any(|it| is_ambient(it.flags))
                || self.interfaces.iter().any(|it| is_ambient(it.flags))
                || self.aliases.iter().any(|it| is_ambient(it.flags))
                || self.enums.iter().any(|it| is_ambient(it.flags))
                || self.modules.iter().any(|it| is_ambient(it.flags))
                || self.import_equals.iter().any(|it| is_ambient(it.flags))
                || self.params.iter().any(|it| is_ambient(it.flags))
                || self.type_params.iter().any(|it| is_ambient(it.flags))
                || self.members.iter().any(|it| is_ambient(it.flags))
                || self.modifiers.iter().any(|it| is_ambient(it.kind.flag()))
        })
    }

    pub(crate) fn is_evaluated_text(&self, node: Node) -> bool {
        !self.known_evaluations.is_empty()
            && self.is_in_known_evaluation(self.start(node))
            && !self.is_in_known_evaluation(self.start(self.parent(node)))
    }

    /// `node.Flags&NodeFlagsAwaitContext != 0`, as set by the parser's first pass. Returns `Err` if it's the context of
    /// the returned top-level statement, which `reparseTopLevelAwait` may reparse.
    pub fn await_context(&self, node: Node) -> Result<bool, Node> {
        self.context_of(node, Flags::ASYNC)
    }

    /// `node.Flags&NodeFlagsYieldContext != 0`
    pub fn yield_context(&self, node: Node) -> bool {
        self.context_of(node, Flags::GENERATOR) == Ok(true)
    }

    /// Returns the state of `NodeFlagsAwaitContext` (`ASYNC`) or `NodeFlagsYieldContext` (`GENERATOR`) that
    /// `setContextFlags` had set where `node` was parsed.
    fn context_of(&self, node: Node, modifier: Flags) -> Result<bool, Node> {
        let is_await = modifier == Flags::ASYNC;
        let (mut below, mut above) = (node, self.parent(node));
        loop {
            if self.is_evaluated_text(below) {
                return Ok(false);
            }
            let kind = self.kind(above);
            match kind {
                Kind::SourceFile => return Err(below),
                Kind::Unknown => return Ok(false),
                // `parseEnumDeclaration` exits both contexts for the members only. `parseModuleBlock` stays in the
                // enclosing contexts.
                Kind::EnumDeclaration if self.kind(below) == Kind::EnumMember => return Ok(false),
                // `parseType` exits both contexts. The elements of a heritage clause are parsed as expressions.
                _ if matches!(self.data(above), NodeData::Type(_))
                    && self.kind(self.parent(above)) != Kind::HeritageClause =>
                {
                    return Ok(false);
                }
                Kind::ExportAssignment | Kind::ExportDeclaration if is_await => return Ok(true),
                Kind::ClassStaticBlockDeclaration if below == self.body(above) => {
                    return Ok(is_await);
                }
                Kind::PropertyDeclaration if below == self.initializer(above) => return Ok(false),
                // `parseParameterEx`: its decorators are parsed in the context that `parseParametersWorker` found,
                // which `parseType` has exited for a function type.
                Kind::Parameter
                    if is_await && matches!(self.data(below), NodeData::Modifier(_)) =>
                {
                    above = self.parent(above);
                    if matches!(self.data(above), NodeData::Type(_)) {
                        return Ok(false);
                    }
                }
                // The part of an exported class after its type parameters, unless the class is in a block.
                Kind::ClassDeclaration | Kind::ClassExpression
                    if is_await
                        && self.flags(above).contains(Flags::EXPORT)
                        && (matches!(self.data(below), NodeData::Member(_))
                            || matches!(below.part(), Some(Part::Extends | Part::Implements)))
                        && (self.find_ancestor(above, |n| {
                            matches!(
                                self.kind(n),
                                Kind::Block
                                    | Kind::ModuleBlock
                                    | Kind::CaseClause
                                    | Kind::DefaultClause
                            )
                        }))
                        .is_none() =>
                {
                    return Ok(true);
                }
                // `parseFunctionExpression`: its name is parsed in its own context combined with the outer one.
                Kind::FunctionExpression
                    if below == self.name(above) && self.flags(above).contains(modifier) =>
                {
                    return Ok(true);
                }
                // `parseSimpleArrowFunctionExpression`: the name had been parsed as an expression.
                Kind::ArrowFunction if self.is_parameter_without_parentheses(above, below) => {}
                _ if kind.is_function_like()
                    && (matches!(self.data(below), NodeData::Param(_))
                        || below == self.body(above)) =>
                {
                    // The `*` of a method is a flag of its function only.
                    let function = self.fns.get(self.function_of(above).idx());
                    return Ok(function.is_some_and(|function| function.flags.contains(modifier)));
                }
                _ => {}
            }
            (below, above) = (above, self.parent(above));
        }
    }

    /// True if `child` is the parameter of the arrow function `x => ..` or `async x => ..`.
    pub fn is_parameter_without_parentheses(&self, arrow_function: Node, child: Node) -> bool {
        let (first_token, start) = (self.start(arrow_function), self.start(child));
        matches!(self.data(child), NodeData::Param(_))
            && (start == first_token
                || start_of_token_before(&self.text, start, b"async") == Some(first_token))
    }

    /// Returns the ranges in which `isInAmbientOrTypeNode` is true: the interfaces, type aliases and type literals, and
    /// the `declare` declarations.
    fn ambient_or_type_ranges(&self) -> &RangeSet<Box<[TextRange]>> {
        self.lazy.cells.ambient_or_type_ranges.get_or_init(|| {
            let has_ambient_nodes = self.has_ambient_nodes();
            let is_ambient = |s: usize| {
                let flags = self.flags_of_statement(StmtId(s as u32));
                flags.contains(Flags::AMBIENT)
            };
            let has_type_statements = !self.interfaces.is_empty() || !self.aliases.is_empty();
            let statements: &[Stmt] = match has_ambient_nodes || has_type_statements {
                true => &self.stmts,
                false => &[],
            };
            let statements = statements.iter().enumerate().filter(|&(s, statement)| {
                matches!(
                    statement.kind,
                    StmtKind::Interface(_) | StmtKind::TypeAlias(_)
                ) || has_ambient_nodes && is_ambient(s)
            });
            let members: &[Member] = match has_ambient_nodes {
                true => &self.members,
                false => &[],
            };
            let members = members.iter();
            let members = members.filter(|member| member.flags.contains(Flags::AMBIENT));
            let literals = self.types.iter();
            let literals = literals.filter(|node| matches!(node.kind, TypeNodeKind::Object(_)));
            RangeSet::new(
                statements
                    .map(|(_, statement)| statement.loc)
                    .chain(members.map(|member| member.loc))
                    // A range whose end is unknown extends to the end of the file.
                    .chain(literals.map(|node| TextRange {
                        pos: node.pos,
                        end: if node.end == 0 { u32::MAX } else { node.end },
                    })),
            )
            .into_boxed()
        })
    }

    /// True if `e` starts inside an expression that a class extends.
    pub fn is_in_class_extends(&self, e: ExprId) -> bool {
        let extends_ranges = self.lazy.cells.class_extends_ranges.get_or_init(|| {
            let bases = self.classes.iter().flat_map(|class| {
                std::iter::once(class.extends).chain(self.ids(class.other_extends))
            });
            let bases = bases.filter(|base| base.is_some());
            // A range whose end is unknown extends to the end of the file.
            RangeSet::new(bases.map(|base| TextRange {
                pos: self[base].pos,
                end: if self[base].end == 0 {
                    u32::MAX
                } else {
                    self[base].end
                },
            }))
            .into_boxed()
        });
        extends_ranges.contain(self[e].pos)
    }

    /// `isInAmbientOrTypeNode`, in one walk up the parents. A node that starts outside every such range needs no walk.
    pub fn is_in_ambient_or_type_node(&self, mut node: Node) -> bool {
        if self.kind == FileKind::Declaration {
            return true;
        }
        let ranges = self.ambient_or_type_ranges();
        if ranges.is_empty() || !ranges.contain(self.start(node)) {
            return false;
        }
        let mut is_modifier = false;
        while node.is_some() {
            let is_type = match self.data(node) {
                NodeData::Stmt(s) => {
                    matches!(
                        self[s].kind,
                        StmtKind::Interface(_) | StmtKind::TypeAlias(_)
                    )
                }
                NodeData::Type(t) => matches!(self[t].kind, TypeNodeKind::Object(_)),
                _ => false,
            };
            if is_type || !is_modifier && self.flags(node).contains(Flags::AMBIENT) {
                return true;
            }
            is_modifier = matches!(self.data(node), NodeData::Modifier(_));
            node = self.parent(node);
        }
        self.kind == FileKind::Declaration
    }

    /// `isThisProperty`
    pub fn is_this_property(&self, node: Node) -> bool {
        self.kind(node).is_access_expression()
            && self.kind(self.expression(node)) == Kind::ThisKeyword
    }

    /// `isInPropertyInitializerOrClassStaticBlock`
    pub fn is_in_property_initializer_or_class_static_block(
        &self,
        node: Node,
        ignore_arrow_functions: bool,
    ) -> bool {
        use Kind::*;
        let found = self.find_ancestor_or_quit(node, |node| match self.kind(node) {
            PropertyDeclaration | ClassStaticBlockDeclaration => ControlFlow::Break(true),
            TypeQuery | JsxClosingElement => ControlFlow::Break(false),
            ArrowFunction if !ignore_arrow_functions => ControlFlow::Break(false),
            Block => {
                let parent = self.kind(self.parent(node));
                if parent.is_function_like_declaration() && parent != ArrowFunction {
                    ControlFlow::Break(false)
                } else {
                    ControlFlow::Continue(())
                }
            }
            _ => ControlFlow::Continue(()),
        });
        found.is_some()
    }

    /// See `Checker::unchecked_jsdoc_types`.
    pub(crate) fn unchecked_jsdoc_types(&self) -> &RangeSet<Box<[TextRange]>> {
        self.lazy.cells.unchecked_jsdoc_ranges.get_or_init(|| {
            if !self.is_js() {
                return RangeSet::new(std::iter::empty()).into_boxed();
            }
            let assigned = self.jsdoc_types.iter().filter_map(|&(owner, ty)| {
                // `checkSourceElement(node.FunctionLikeData().FullSignature)`
                (!matches!(owner, JsDocTypeOwner::Fn(_))).then_some(ty)
            });
            let class_names = self.augments_tags.iter().filter_map(|tag| {
                // The `extends` clause has a copy of the type arguments, which is checked.
                let name = &self[tag.class_name];
                let mut moved = self.ids(self[tag.class].extends_args);
                let is_moved = moved.any(|it| (name.pos..name.end).contains(&self[it].pos));
                (!is_moved).then_some(tag.class_name)
            });
            let assigned = assigned.chain(class_names);
            let operands = self.types.iter().filter_map(|node| match node.kind {
                TypeNodeKind::JSDoc {
                    ty,
                    kind: JSDocTypeKind::Optional | JSDocTypeKind::Variadic,
                    ..
                } => Some(ty),
                _ => None,
            });
            RangeSet::new(assigned.chain(operands).map(|ty| TextRange {
                pos: self[ty].pos,
                end: self[ty].end,
            }))
            .into_boxed()
        })
    }

    fn type_query_ranges(&self) -> &RangeSet<Box<[TextRange]>> {
        self.lazy.cells.type_query_ranges.get_or_init(|| {
            let queries = self.types.iter();
            let queries = queries.filter(|node| matches!(node.kind, TypeNodeKind::Typeof { .. }));
            // A range whose end is unknown extends to the end of the file.
            RangeSet::new(queries.map(|node| TextRange {
                pos: node.pos,
                end: if node.end == 0 { u32::MAX } else { node.end },
            }))
            .into_boxed()
        })
    }

    /// `IsInTypeQuery`. The operand of a `typeof` in a type is stored as an expression. A node that starts outside
    /// every `typeof` type needs no walk. That matters because the walk from each link of `a.b.b ..` is as long as the
    /// rest of the chain.
    pub fn is_in_type_query(&self, mut node: Node) -> bool {
        let query_ranges = self.type_query_ranges();
        // A name's start isn't known without the text, but it's inside the node it names.
        if query_ranges.is_empty() || !query_ranges.contain(self.start(node.row())) {
            return false;
        }
        loop {
            match self.data(node) {
                NodeData::Expr(e)
                    if matches!(
                        self.checked_kind(e),
                        ExprKind::Ident(_) | ExprKind::This | ExprKind::Dot { .. }
                    ) => {}
                NodeData::Part(Part::Name, _) => {}
                NodeData::Type(t) => return matches!(self[t].kind, TypeNodeKind::Typeof { .. }),
                _ => return false,
            }
            node = self.parent(node);
        }
    }

    /// `getSuperContainer` with `stopOnFunctions`
    pub fn get_super_container(&self, mut node: Node) -> Node {
        use Kind::*;
        loop {
            node = self.parent(node);
            match self.kind(node) {
                Unknown => return Node::NONE,
                ComputedPropertyName => node = self.parent(node),
                FunctionDeclaration
                | FunctionExpression
                | ArrowFunction
                | PropertyDeclaration
                | PropertySignature
                | MethodDeclaration
                | MethodSignature
                | Constructor
                | GetAccessor
                | SetAccessor
                | ClassStaticBlockDeclaration => return node,
                Decorator => {
                    let parent = self.parent(node);
                    if self.kind(parent) == Parameter
                        && self.kind(self.parent(parent)).is_class_element()
                    {
                        node = self.parent(parent);
                    } else if self.kind(parent).is_class_element() {
                        node = parent;
                    }
                }
                _ => {}
            }
        }
    }
}

/// `KindFirstTypeNode <= kind && kind <= KindLastTypeNode`
fn is_in_type_node_range(kind: Kind) -> bool {
    (Kind::TypePredicate..=Kind::ImportType).contains(&kind)
}

/// The inverse of `ModifierToFlag`.
fn kind_of_modifier(flag: Flags) -> Kind {
    const KINDS: [(Flags, Kind); 15] = [
        (Flags::EXPORT, Kind::ExportKeyword),
        (Flags::DEFAULT, Kind::DefaultKeyword),
        (Flags::AMBIENT, Kind::DeclareKeyword),
        (Flags::ABSTRACT, Kind::AbstractKeyword),
        (Flags::ASYNC, Kind::AsyncKeyword),
        (Flags::STATIC, Kind::StaticKeyword),
        (Flags::READONLY, Kind::ReadonlyKeyword),
        (Flags::PRIVATE, Kind::PrivateKeyword),
        (Flags::PROTECTED, Kind::ProtectedKeyword),
        (Flags::PUBLIC, Kind::PublicKeyword),
        (Flags::OVERRIDE, Kind::OverrideKeyword),
        (Flags::ACCESSOR, Kind::AccessorKeyword),
        (Flags::CONST, Kind::ConstKeyword),
        (Flags::IN, Kind::InKeyword),
        (Flags::OUT, Kind::OutKeyword),
    ];
    let found = KINDS.iter().find(|(modifier, _)| *modifier == flag);
    found.map_or(Kind::Unknown, |&(_, kind)| kind)
}

impl File<'_> {
    /// `GetDeclarationContainer`
    pub fn get_declaration_container(&self, node: Node) -> Node {
        let declaration = self.find_ancestor(self.get_root_declaration(node), |node| {
            !matches!(
                self.kind(node),
                Kind::VariableDeclaration
                    | Kind::VariableDeclarationList
                    | Kind::ImportSpecifier
                    | Kind::NamedImports
                    | Kind::NamespaceImport
                    | Kind::ImportClause
            )
        });
        self.parent(declaration)
    }
}
