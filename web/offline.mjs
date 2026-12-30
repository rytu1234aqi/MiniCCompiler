// Produce a self-contained file: no CDN, server, network requests or installed SDK.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const read = (file) => readFileSync("dist/" + file, "utf8");
const b64 = (file) => readFileSync("dist/" + file).toString("base64");
let html = read("index.html");
const embedded = {
  js: "data:text/javascript;base64," + b64("wasm/studio.js"),
  binary: b64("wasm/studio.wasm"),
};
html = html.replace(
  /<script type="module" crossorigin src="\.\/([^"]+)"><\/script>/,
  (_, file) =>
    "<script>window.embedded=" +
    JSON.stringify(embedded) +
    '</script><script type="module">' +
    read(file).replace(/<\/script/gi, "<\\/script") +
    "</script>",
);
html = html.replace(
  /<link rel="stylesheet" crossorigin href="\.\/([^"]+)">/,
  (_, file) => "<style>" + read(file) + "</style>",
);
if (
  !html.includes("window.embedded=") ||
  html.includes('crossorigin href="./assets/')
)
  throw Error("Unexpected Vite output");
mkdirSync("../outputs", { recursive: true });
writeFileSync("../outputs/MiniC-Showcase.html", html);
