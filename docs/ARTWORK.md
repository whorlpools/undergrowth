# Artwork guide

The current drawings in `art/` are made from the 3D cat in `source/cat-model`, seen from five directions, with a thin outline added. Replace any of them, one file at a time.

## Files

`art/<age>/<pose>/<direction>/<part>.<layer>.png`

- **pose**: `stand`, `sit`
- **age**: `kitten` or `adult`. Each has its own head and body. Both are drawn to fill the same canvas; the game makes the kitten smaller. `kitten-short`, `kitten-long`, `adult-short` and `adult-long` hold only the face (`head`, `eyes`, `lash`, `blink`, `whiskers`) for the short and long muzzles; the long ones also have their own `earL`, `earR` and `torso`, because that head is flatter on top. Everything else is shared with the normal cat, so a new body drawing needs making only once per age.
- **direction**: `S` front, `SE` front right, `E` right side, `NE` back right, `N` back. The game mirrors these for the three left-facing views, and swaps the coat's left and right back so markings stay on the correct side.
- **part**: `torso`, `head`, `tail` (the half nearest the body), `tip` (the end half), `earL`, `earR`, `legFL`, `legFR`, `legHL`, `legHR`. Front-facing views also have `eyes`, `lash`, `blink` and `whiskers`. L and R are the cat's own left and right; F is front and H is hind.
- **layer**:
  - `shape`: the filled silhouette, white where fully lit, tinted where shaded. The coat is multiplied by it, so leave out fur colour.
  - `ink`: outlines, eyes, nose, inner ear and fur strokes. Drawn on top, unchanged.
  - `eyes` has a `shape`: the opening between the lids and its shading. The game draws the iris and pupil inside it, in the player's colour. `lash` is the lash line and highlights on top. `blink` is the lids, drawn shut; the game slides them down over the eye.
  - `lash` and `whiskers` have `ink` only.
  - The `tail` and `tip` drawings are the long tail. The game shortens them for the normal and short tails.

## Export settings

| Setting | Value |
| --- | --- |
| Canvas | Exactly 1024 x 1024 px, never trimmed |
| Format | PNG, 8-bit RGBA, sRGB |
| Background | Fully transparent |
| Ground | y = 800 |
| Centre of the cat | x = 512 |

Draw every part on the same full canvas, in its final position, then export each layer. `templates/<age>/<pose>/<direction>/` has one guide per part, plus the assembled view.

## Reading a template

- **Blue** is the part itself.
- **Yellow** is overlap. It fades into the neighbouring part, so keep drawing through it and do not outline the end.
- **Pink** is a 14 px spare edge. Outlines and fur tufts may reach into it. Anything beyond it would be cut off.
- **Red dots** are the joints, with their coordinates listed at the top. Keep elbows, knees and paws on them.

## Adding your drawing

1. Save over the matching file in `art/`.
2. Run `npm run art:check`. It lists any file with the wrong size, a solid background, or pixels outside the mesh.
3. Run `npm run art:pack`, then `npm run dev` to see it move.

Nothing is resized, recoloured or redrawn. Sheets for the browser are stored as WebP at quality 90, and your PNG originals are never modified. A drawing that does not fit stops the build with an explanation.

A cat with different proportions needs new meshes and coat mapping, not only new drawings. The proportions come from the model, which `tools/model.ts` reads.

Do not run `npm run art:model` after adding your own drawings. It overwrites `art/` with the ones made from the model.

## Coat map

`templates/coat-map.png` is the 2048 x 2048 layout. It is the 3D model's own texture layout, so a texture made for the model fits the game cat as it is. The top half and the bottom half are the two sides of the cat, mirrored.

The ready-made coats are in `source/cat-model/coats`. They sit under the player's paint, and erasing paint brings them back.
