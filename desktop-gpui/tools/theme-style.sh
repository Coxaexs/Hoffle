#!/bin/zsh
# Prints a <script> that dresses a bundled page in the app's theme as the web does: the theme's
# colours (what applyThemeToDocument sets) and its own stylesheet from app/theme-css/, which the web
# loads only while that theme is on and so is not among the page's <link>s. Run after fx-web-sync.sh.
set -e
ssh -o ClearAllForwardings=yes home 'mkdir -p ~/.cache/fx-bundle && cd ~/.cache/fx-web-main && cat > ~/.cache/fx-bundle/themes-entry.ts <<"JS"
import { BUILTIN_THEMES, applyThemeToDocument } from "/home/coxaexs/.cache/fx-web-main/lib/themes";
import { readFileSync, existsSync } from "node:fs";
const out: Record<string, unknown> = {};
for (const theme of BUILTIN_THEMES) {
  const vars: Record<string, string> = {};
  const data: Record<string, string> = {};
  (globalThis as any).window = { localStorage: { setItem() {}, getItem: () => null }, dispatchEvent() {} };
  (globalThis as any).document = {
    documentElement: { dataset: data, style: { setProperty: (name: string, value: string) => (vars[name] = value), removeProperty() {} } },
    getElementById: () => null,
    createElement: () => ({}),
    head: { appendChild() {} },
  };
  applyThemeToDocument(theme);
  const group = theme.id.startsWith("msn") ? "msn" : theme.id.startsWith("linen") ? "linen" : theme.id;
  const file = `app/theme-css/${group}.css`;
  out[theme.id] = { data, vars, file: existsSync(file) ? group : null };
}
const css: Record<string, string> = {};
for (const theme of Object.values(out) as any[]) if (theme.file) css[theme.file] = readFileSync(`app/theme-css/${theme.file}.css`, "utf8");
const json = JSON.stringify({ themes: out, css }).replace(/<\//g, "<\\/");
process.stdout.write(`<script>(function(){var T=${json},root=document.documentElement,d=root.dataset,set=[];
// The page lies over the whole window: no theme backdrop may ever paint it.
var clear="\\n:root:root:root,:root:root:root body{background:transparent!important}:root:root:root::before,:root:root:root::after,:root:root:root body::before,:root:root:root body::after{content:none!important}";
var style=document.createElement("style");style.id="hoffle-theme-css";
var seen=new MutationObserver(function(records){apply(records.some(function(r){return r.attributeName==="data-custom-theme-id"})?d.customThemeId||d.theme:d.theme);seen.takeRecords()});
function apply(id){var t=T.themes[id];if(!t)return;set.forEach(function(n){root.style.removeProperty(n)});set=Object.keys(t.vars);
set.forEach(function(n){root.style.setProperty(n,t.vars[n])});for(var k in t.data)d[k]=t.data[k];style.textContent=t.file?T.css[t.file]+clear:""}
seen.observe(root,{attributes:true,attributeFilter:["data-theme","data-custom-theme-id"]});
document.head.appendChild(style);
new MutationObserver(function(m){if(m.some(function(r){return Array.prototype.some.call(r.addedNodes,function(n){return n.nodeName==="LINK"})}))document.head.appendChild(style)}).observe(document.head,{childList:true});
})();</script>`);
JS
NODE_PATH=$HOME/huddle/node_modules $HOME/huddle/node_modules/.bin/esbuild ~/.cache/fx-bundle/themes-entry.ts --bundle --platform=node --format=cjs --tsconfig=tsconfig.json --define:import.meta.glob=__glob --banner:js="const __glob=()=>({});" --log-level=error --outfile=$HOME/.cache/fx-bundle/themes.cjs && $HOME/huddle/node_modules/.bin/node ~/.cache/fx-bundle/themes.cjs'
