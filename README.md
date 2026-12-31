# Undergrowth: character prototype

One cat, drawn in flat illustrated parts, bent by a skeleton, wearing a coat you can paint.

    npm install
    npm run dev        # open the printed address
    npm run build      # static site in dist/, host it anywhere
    npm run standalone # one self-contained HTML file in standalone/

Pushing to `main` checks the artwork, builds the site and publishes it with GitHub Pages.

## Layout

| Folder | What it does |
| --- | --- |
| `src/character` | Rig loading, skeleton and gait, drawing one cat, the saved-cat file format |
| `src/coat` | Coat atlas, the five colour layers, brushes, undo, ready-made coats. No knowledge of animation |
| `src/world` | The 25 x 35 clearing and its stand-in scenery |
| `src/lab` | Skeleton and paw overlays for the Inspect screen |
| `src/input.ts` | Local input only |
| `src/main.ts` | The Paint, Roam and Inspect screens |
| `public/cat` | Generated rig and sheets the browser loads |
| `source/cat-model` | The 3D cat and its coats. Used only when building the drawings, never loaded by the game |
| `art`, `templates` | Artwork sources and illustrator guides, see `docs/ARTWORK.md` |
| `tools` | Build-time only: rig baker, artwork checker and packer, browser test |

## Checks

    npm run build && npx vite preview &
    npm run standalone # one self-contained HTML file in standalone/
    npm run verify     # needs Chrome; set CHROME to its path

`verify` marks places on the coat, then reads the rendered pixels back in all eight directions while the cat walks, runs and sits. Marks turned edge-on to the viewer are skipped. It also checks paw sliding, undo, the order and saving of the coat layers, and export and import.

## Coat layers

From the bottom up: base, second, third, unders, markings, then the player's own painting. `src/coat/look.ts` lays them down. The base is a plain colour or a ready-made coat; every other layer is one pattern in one colour.

The same look also holds the inner ear and nose colours (applied through `public/cat/coats/bare.webp`) and the body: age, muzzle, tail length, eye colour and pupil size (`src/character/body.ts`). The colours offered and the Random button's kinds of cat (tabby, tortoiseshell, pointed and so on) are in `src/coat/random.ts`: only colours real cats have, in combinations that go together.

Patterns are described in `tools/patterns.ts`. `npm run patterns` draws them to `public/cat/patterns` as grey images on the coat map: white where the colour goes, black where it does not. A 2048 x 1024 image is used on both sides of the cat, a 2048 x 2048 one has its own right side. A hand-drawn image in the same form can replace any of them; running the command again would overwrite it. Do not rename or remove a pattern that saved cats may be wearing.

## Tuning

- Movement: `src/character/motion.ts`
- The kitten and the adult: `FACES` and the kitten's proportions in `tools/model.ts`, then `npm run art:model && npm run rig`
- The short and long muzzles: `MUZZLES` in `tools/model.ts`, then `npm run art:model && npm run rig`
- How big each age is in the world, and tail lengths: `AGES` and `TAILS` in `src/character/body.ts`
- Poses and how the model's bones drive the game's skeleton: `tools/model.ts`, then `npm run art:model && npm run rig`
- Which part draws in front: `ORDER` in `tools/bake.ts`, then `npm run art:model && npm run rig`

Changing the coat map layout breaks existing saved cats. Change the `adult-2` atlas name in `src/character/store.ts` when you do.
