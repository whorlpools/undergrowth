// Packs dist/ into one HTML file that needs no server. Run `npm run build` first.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
const D = 'dist/', text = (f: string) => readFileSync(D + f, 'utf8'), b64 = (f: string) => readFileSync(D + f).toString('base64')
const ids = readdirSync(D + 'cat/rig').map(f => f.replace('.json', '')), map = (l: string[], f: (k: string) => string) => Object.fromEntries(l.map(k => [k, f(k)]))
const data = { eye: b64('cat/eye.webp'), skeleton: JSON.parse(text('cat/skeleton.json')), sheets: JSON.parse(text('cat/art/sheets.json')), rig: map(ids, k => deflateSync(readFileSync(`${D}cat/rig/${k}.json`), { level: 9 }).toString('base64')), art: map(ids.flatMap(k => [k + '.shape', k + '.ink']), k => b64(`cat/art/${k}.webp`)), coats: map(readdirSync(D + 'cat/coats').map(f => f.replace('.webp', '')), k => b64(`cat/coats/${k}.webp`)), patterns: map(readdirSync(D + 'cat/patterns').map(f => f.replace('.webp', '')), k => b64(`cat/patterns/${k}.webp`)) }
const named = (r: RegExp) => 'assets/' + readdirSync(D + 'assets').find(f => r.test(f))!
const css = text(named(/\.css$/)).replace(/url\(["']?(?:\.\/)?([^"')]+\.woff2)["']?\)/g, (_, f) => `url(data:font/woff2;base64,${b64('assets/' + f.split('/').pop())})`)
const shim = `window.__cat=${JSON.stringify(data).replace(/</g, '\\u003c')}`
const js = text(named(/^game.*\.js$/)).replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--').replace(/import\.meta\b/g, '({url:document.baseURI})')
let html = text('index.html').replace(/<link rel="(manifest|apple-touch-icon)"[^>]*>\n?/g, '').replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${css}</style>`).replace(/<script type="module"[^>]*><\/script>/, '')
if (/\bimport\.meta\b|^\s*(import|export)[\s{]/m.test(js)) throw new Error('The bundle still needs a module loader')
// A classic script, not a module: some phone file viewers refuse modules in local files.
html = html.replace('</body>', () => `<script>${shim}</script>\n<script>(async()=>{'use strict';${js}\n})().catch(e=>{const o=document.getElementById('oops');if(o){o.hidden=false;o.textContent='The game could not start here: '+(e&&e.message||e)}})</script>\n</body>`)
// Visible until the game removes it, so a viewer that blocks scripts shows a reason instead of an empty page.
html = html.replace('<p id="oops" hidden></p>', '<p id="oops">Opening the cat studio…<br><br>If this message stays, this viewer is showing the page without running it. Open the file in a web browser instead.</p>')
html = html.replace('</head>', '<noscript><style>#bar,#turn,#panel,#hud,#stick{display:none!important}</style></noscript>\n</head>')
if (/(src|href)="\.?\/?(assets|cat)\//.test(html)) throw new Error('Something still points outside the file')
mkdirSync('standalone', { recursive: true }); writeFileSync('standalone/undergrowth-cat-studio.html', html); console.log((html.length / 1e6).toFixed(1) + ' MB')
