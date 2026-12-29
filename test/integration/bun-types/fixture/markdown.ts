Bun.markdown.html("# a", { tagFilter: true, headings: { ids: true, autolink: true } });
Bun.markdown.render("# a", {}, { tables: false, headings: { ids: true } });
Bun.markdown.render("# a", {}, { headings: { ids: true, autolink: true } });
Bun.markdown.react("# a", undefined, { headings: true, reactVersion: 18 });
Bun.markdown.react("# a", undefined, { headings: { ids: true, autolink: true } });

declare const shared: Bun.markdown.Options;
Bun.markdown.render("# a", {}, shared);
Bun.markdown.react("# a", undefined, shared);

// @ts-expect-error only html() filters tags
Bun.markdown.render("# a", {}, { tagFilter: true });
// @ts-expect-error only html() filters tags
Bun.markdown.react("# a", undefined, { tagFilter: true });

export {};
