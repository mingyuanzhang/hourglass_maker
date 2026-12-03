# Hourglass

Shape a salt hourglass any way you like, watch it run, then print it, fill it with table salt and glue it shut.

Open **index.html** directly in a browser. Nothing to install.

## Play

- **Drag a glass wall** to blow it out or pinch it in. Scroll or `[` `]` sets how wide a stretch of glass you heat.
- **Drag an end** (the blue grip) to stretch or squash the glass. **Drag the salt line** to add or remove salt.
- **Space** turns it over and runs it; `1` `2` `3` set 1×, 4× or 16× speed, **Enter** skips to the end. `Z` undoes.
- Set the **hole at the neck** with the slider or type any size (1–30 mm). The panel shows how long it runs as you shape.

Free play only: there are no levels. The shape has no rules either: walls can be any angle and the neck any size. The throat is always the narrowest point, because it is the hole. The panel warns, without blocking, about:
- walls flatter than 45° (drawn in red): they print in the air and sag, and a support could never be taken out of a closed glass;
- holes under 4 mm (salt may jam), too much salt (the heap chokes the neck), salt left on flat walls, a narrow fill hole, and a glass bigger than most printers.

## Salt physics (src/model.js)

- **Flow:** Beverloo's law, W = C·ρ·√g·(D − k·d)^2.5, for table salt (d = 0.4 mm, ρ = 1.2 g/cm³, C = 0.58, k = 1.5): about 1.5 g/s through a 4 mm hole. The rate does not depend on how much salt is above, so the time is grams that pass ÷ rate. Table salt jammed in a printed 3 mm hole, so anything under ten grains (4 mm) is flagged as a jam risk.
- **Top:** salt drains through a crater at the angle of repose (34°). Where a wall is flatter than that, salt stays lying on it, and the game says how much.
- **Bottom:** a heap at the angle of repose. If the heap reaches the throat before the top is empty, the hourglass **chokes**.
- **Calibration:** time your printed hourglass, enter the seconds, and the game scales the flow to your salt and printer. Do this before gluing the cap on, while you can still add or take out salt.

## Print (src/print.js)

Two STL files, downloaded separately (**E** downloads both):
- **The hourglass**, one closed piece: a flat floor on the bed, the lower bulb, the neck, the upper bulb, and an **open top**. The end of the upper bulb is the fill hole, with a flat rim around it. The wall is 1.6 mm thick at every angle (the outside follows the inside at that distance, measured square to the wall).
- **The cap**, a flat disk 2 mm thick, as wide as the rim. The floor is also 2 mm thick, so the closed hourglass is symmetric.

Fill: pour the weighed salt in through the top. Tape over the hole, turn it over and time it, and add or take out salt until the time suits you. Then glue the cap onto the rim (superglue or epoxy). Print in clear PETG or PLA with 4 walls and no supports.

## Develop

- `npm test`: flow, free shaping, even wall thickness, crater and heap volumes, residue on flat walls, choking, closed body and cap meshes, each on the bed, that stack into the full hourglass, and the sag warning agreeing with the mesh.
- `npm run build` bundles `src/` into `app.bundle.js` (works from `file://`). Put each export on its own line: the build refuses `export const a = 1, b = 2`, because the bundle would lose `b`.
- `npm run browser-check` shapes, runs and turns over a glass, types a 12 mm neck, and checks the sag warning in headless Chrome, saving screenshots to `artifacts/`. If Node can't start Chrome, start it yourself and set `CHROME_PROFILE`.

Next: sand-driven gadgets (paddle wheel, tipping cup, bell).
