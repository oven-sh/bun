"use dough";

interface Config {
  retries: number;
}

const config = JSON.parse('{"retries":"3"}') as Config;
console.log(config.retries + 1);
