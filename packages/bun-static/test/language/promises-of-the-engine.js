const text = new Response("text").text();
console.log(Promise.resolve(text) === text);
