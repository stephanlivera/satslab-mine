// The site must work under a strict CSP with nothing from anywhere else.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DISCLAIMER, URL_TEXT } from "../src/card.js";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const scripts = readdirSync(join(ROOT, "src")).map((name) => `src/${name}`);
const shipped = ["index.html", "style.css", "favicon.svg", ...scripts];
const html = read("index.html");
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; media-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

test("no inline scripts, styles or handlers in the page", () => {
  for (const tag of html.match(/<script\b[^>]*>/g)) assert.match(tag, /\ssrc="\/src\/main\.js"/);
  assert.match(html, /<script[^>]*><\/script>/);
  assert.doesNotMatch(html, /<style\b/i);
  assert.doesNotMatch(html, /\sstyle\s*=/i);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(html, /javascript:/i);
  assert.doesNotMatch(read("favicon.svg"), /<script|<style|\sstyle=/i);
});

test("no banned constructs in the modules", () => {
  const banned = [/\beval\s*\(/, /new\s+Function\b/, /\.innerHTML\b/, /\.outerHTML\b/, /insertAdjacentHTML/, /document\.write/, /cssText/, /setAttribute\(\s*["'`]style/, /setTimeout\(\s*["'`]/, /import\s*\(/];
  for (const path of scripts) for (const pattern of banned) assert.doesNotMatch(read(path), pattern, path);
});

test("the engine has no clock, no dice and no page", () => {
  for (const name of ["engine", "rng", "events", "bots"]) {
    assert.doesNotMatch(read(`src/${name}.js`).replace(/\/\/.*$/gm, ""), /Math\.random|Date\b|performance|window|document/, name);
  }
});

test("every URL is ours", () => {
  for (const path of shipped) {
    for (const [url] of read(path).matchAll(/(?:https?:)?\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+[^\s"'`)]*/gi)) {
      if (path === "favicon.svg" && url === "http://www.w3.org/2000/svg") continue; // a namespace, never fetched
      assert.match(url, /^https:\/\/(?:mine\.)?satslab\.cc(?:\/|$)/, `${path}: ${url}`);
    }
  }
  assert.doesNotMatch(read("style.css"), /@import/);
});

test("everything the page points at exists", () => {
  const local = [...html.matchAll(/(?:src|href)="(\/[^"]*)"/g)].map((m) => m[1]);
  const fonts = [...read("style.css").matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(local.length >= 6 && fonts.length === 3);
  for (const path of [...local, ...fonts]) assert.ok(existsSync(join(ROOT, path)), path);
  for (const path of scripts) {
    for (const [, name] of read(path).matchAll(/from "\.\/([^"]+)"/g)) assert.ok(scripts.includes(`src/${name}`), `${path} imports ${name}`);
  }
});

test("link previews are complete", () => {
  const meta = Object.fromEntries([...html.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  for (const name of ["og:type", "og:site_name", "og:title", "og:description", "og:image:alt", "twitter:title", "twitter:description", "description"]) assert.ok(meta[name], name);
  assert.equal(meta["og:url"], "https://mine.satslab.cc/");
  assert.equal(meta["og:image"], "https://mine.satslab.cc/assets/og-image.png");
  assert.equal(meta["twitter:image"], meta["og:image"]);
  assert.equal(meta["twitter:card"], "summary_large_image");
  assert.deepEqual([meta["og:image:width"], meta["og:image:height"]], ["1200", "630"]);
  const png = readFileSync(join(ROOT, "assets/og-image.png"));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
  assert.ok(html.includes('<link rel="canonical" href="https://mine.satslab.cc/">'));
  assert.equal(URL_TEXT, "https://mine.satslab.cc");
});

test("the footer line is on the menu, the end card and the PNG", () => {
  const line = "Just a game \u2014 real Bitcoin retargets every 2,016 blocks and halves every 210,000.";
  assert.equal(DISCLAIMER, line);
  assert.equal(html.split(line).length - 1, 2);
  for (const id of ["menu", "end"]) {
    const from = html.indexOf(`<section id="${id}"`);
    assert.ok(html.slice(from, html.indexOf("</section>", from)).includes(line), id);
  }
  assert.match(read("src/card.js"), /text\(DISCLAIMER/);
});

test("serve.py sends the exact production CSP", () => {
  const source = read("scripts/serve.py");
  const block = source.slice(source.indexOf("CSP = ("), source.indexOf("\n)", source.indexOf("CSP = (")));
  assert.equal([...block.matchAll(/"([^"]*)"/g)].map((m) => m[1]).join(""), CSP);
});
