Bun.markdown.html("# a", { tagFilter: true, headings: { ids: true, autolink: true } });
Bun.markdown.render("# a", {}, { tables: false, headings: { ids: true } });
Bun.markdown.react("# a", undefined, { headings: true, reactVersion: 18 });

declare const shared: Bun.markdown.Options;
Bun.markdown.render("# a", {}, shared);
Bun.markdown.react("# a", undefined, shared);

// @ts-expect-error only html() filters tags
Bun.markdown.render("# a", {}, { tagFilter: true });
// @ts-expect-error only html() links headings
Bun.markdown.render("# a", {}, { headings: { autolink: true } });
// @ts-expect-error only html() filters tags
Bun.markdown.react("# a", undefined, { tagFilter: true });
// @ts-expect-error only html() links headings
Bun.markdown.react("# a", undefined, { headings: { autolink: true } });

export {};
