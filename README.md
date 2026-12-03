# Hourglass

Shape a salt hourglass to hit a target time, watch it run, then print it and fill it with table salt.

Open **index.html** directly in a browser. Nothing to install.

## Play

- **Drag a glass wall** to blow it out or pinch it in. Scroll or `[` `]` sets how wide a stretch of glass you heat.
- **Drag an end** (the blue grip) to stretch or squash the glass. **Drag the salt line** to add or remove salt.
- **Space** turns it over and runs it; `1` `2` `3` set 1×, 4× or 16× speed, **Enter** skips to the end. `Z` undoes.
- Levels give a target time, a box it must fit in, sometimes a fixed washer hole, and a filament budget.
  Stars: within 10 %, within 2 %, and within 2 % on budget. Free play has no target.

The glass can never be steeper than 45° from vertical. That is the print rule (no supports), and the wall gives way around your hand to keep it.

## Salt physics (src/model.js)

- **Flow:** Beverloo's law, W = C·ρ·√g·(D − k·d)^2.5, for table salt (d = 0.4 mm, ρ = 1.2 g/cm³, C = 0.58, k = 1.5): about 0.6 g/s through a 3 mm hole. The rate does not depend on how much salt is above, so the time is grams that pass ÷ rate. Holes under six grains (2.4 mm) are flagged as jam risks.
- **Top:** salt drains through a crater at the angle of repose (34°). Wherever the wall is flatter than that (such as the washer ring), salt stays behind.
- **Bottom:** a heap at the angle of repose. If the heap reaches the washer before the top is empty, the hourglass **chokes**.
- **Calibration:** time your printed hourglass, enter the seconds, and the game scales the flow to your salt and printer. It then predicts each of the four washers.

## Print (src/print.js)

One STL plate holds two identical halves, a sleeve, and four washers. Washer #1 has the hole you chose, and #2–#4 are each 0.15 mm wider (printed holes come out small); the number of rim notches is the washer number. Halves print cap-down, with 1.6 mm walls, in clear PETG or PLA. Each half's neck is a 9 mm tube (5.6 mm outside) that pushes into the sleeve, and the washer is clamped between the two tube ends.

Fill: pour the salt into one half, drop the washer into the sleeve, and push both halves in. Seal with a drop of glue or tape.

## Develop

- `npm test`: flow, shaping limits, crater and heap volumes, choking, closed meshes with no overhangs, and a search that proves every level has a three-star answer.
- `npm run build` bundles `src/` into `app.bundle.js` (works from `file://`).
- `npm run browser-check` shapes, runs, and turns over a glass in headless Chrome, saving screenshots to `artifacts/`. If Node can't start Chrome, start it yourself and set `CHROME_PROFILE`.

Next: sand-driven gadgets (paddle wheel, tipping cup, bell).
