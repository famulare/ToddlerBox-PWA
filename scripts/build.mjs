import { cp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
function runtimeAsset(path) {
  return !path.endsWith(".py") &&
    !/\/(sources|scores|instrument|sustain)(\/|$)/.test(path) &&
    !path.endsWith("/music/keys/manifest.json") &&
    !/\/math\/audio\/(catalog\.json|(plus|minus|equals)\.wav)$/.test(path);
}

await rm("dist", {recursive: true, force: true});
execFileSync("node_modules/.bin/tsc", [], {stdio: "inherit"});
await cp("public", "dist", {recursive: true, filter: runtimeAsset});

const shell = new Map();
const files = (await readdir("dist", {recursive: true, withFileTypes: true}))
  .filter(entry => entry.isFile())
  .map(entry => entry.parentPath + "/" + entry.name)
  .sort();
for (const file of files) {
  const url = file.slice("dist".length).replace(/\/index\.html$/, "/");
  // Attribution remains available online. The recovery page always comes from the network.
  if (url.startsWith("/update/") || url.includes("/licenses/") ||
      /\.(md|txt)$/.test(url) || /\/(upstream-|build-manifest)/.test(url)) continue;
  shell.set(url, hash(await readFile(file)));
}
const worker = await readFile("scripts/offline-worker.js", "utf8");
const assets = JSON.stringify(Object.fromEntries([...shell.keys()].sort().map(url => [url, shell.get(url)])));
const release = "toddlerbox-" + hash(assets + worker).slice(0,16);
const updatePage = "dist/update/index.html";
await writeFile(updatePage, (await readFile(updatePage, "utf8")).replace("__RELEASE__", release));
await writeFile("dist/sw.js", "const SHELL = " + assets + ";\nconst CACHE = '" + release + "';\n" + worker);
