const { finish, same, together } = require("../lib.mjs");
const Handlebars = require("handlebars");

function work(id) {
  together();
  for (let i = 0; i < 200; i++) {
    const template = Handlebars.compile(`<h1>${id}-${i} {{title}}</h1>{{#each items}}<i>{{this}}</i>{{/each}}{{#if done}}!{{/if}}`);
    same("html", template({ title: `a&${id}`, items: [id, i], done: true }), `<h1>${id}-${i} a&amp;${id}</h1><i>${id}</i><i>${i}</i>!`);
  }
}

finish(id => new Thread(work, id));
