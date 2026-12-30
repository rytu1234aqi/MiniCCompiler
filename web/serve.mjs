import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
const root = fileURLToPath(new URL("./dist/", import.meta.url));
const mimes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".ttf": "font/ttf",
};
export function serve(port = 0) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      const path = resolve(
        root,
        url.pathname === "/"
          ? "index.html"
          : "." + decodeURIComponent(url.pathname),
      );
      if (!path.startsWith(resolve(root) + sep)) throw new Error();
      const body = await readFile(path);
      res.writeHead(200, {
        "Content-Type": mimes[extname(path)] || "application/octet-stream",
        "Cache-Control": "no-cache",
      });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end("Not found");
    }
  });
  return new Promise((ok, fail) => {
    server.on("error", fail);
    server.listen(port, "127.0.0.1", () => ok(server));
  });
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await readFile(resolve(root, "index.html"));
  const server = await serve(Number(process.env.MINIC_PORT || 4173)).catch(
    (e) => {
      if (e.code === "EADDRINUSE") return serve();
      throw e;
    },
  );
  const url = "http://127.0.0.1:" + server.address().port + "/";
  console.log("MiniC Studio   " + url + "   (Ctrl+C to stop)");
  if (process.argv.includes("--open") && process.platform === "win32")
    spawn("explorer.exe", [url], { windowsHide: true });
}
