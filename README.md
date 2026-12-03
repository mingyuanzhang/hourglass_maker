# Hourglass

Shape a salt hourglass to hit a target time, watch it run, then print it and fill it with table salt.

Open **index.html** directly in a browser. Nothing to install.

## Play

- **Drag a glass wall** to blow it out or pinch it in. Scroll or `[` `]` sets how wide a stretch of glass you heat.
- **Drag an end** (the blue grip) to stretch or squash the glass. **Drag the salt line** to add or remove salt.
- **Space** turns it over and runs it; `1` `2` `3` set 1×, 4× or 16× speed, **Enter** skips to the end. `Z` undoes.
- Levels give a target time, a box it must fit in, sometimes a fixed hole, and a filament budget.
  Stars: within 10 %, within 2 %, and within 2 % on budget. Free play has no target.

The glass can never be steeper than 45° from vertical. That is the print rule (no supports), and the wall gives way around your hand to keep it.

## Salt physics (src/model.js)

- **Flow:** Beverloo's law, W = C·ρ·√g·(D − k·d)^2.5, for table salt (d = 0.4 mm, ρ = 1.2 g/cm³, C = 0.58, k = 1.5): about 1.5 g/s through a 4 mm hole. The rate does not depend on how much salt is above, so the time is grams that pass ÷ rate. Holes start at 4 mm: table salt jammed in a printed 3 mm hole, so anything under ten grains (4 mm) is flagged as a jam risk.
- **Top:** salt drains through a crater at the angle of repose (34°). The walls are never flatter than 45° (the print rule), so the funnel into the hole drains completely.
- **Bottom:** a heap at the angle of repose. If the heap reaches the throat before the top is empty, the hourglass **chokes**.
- **Calibration:** time your printed hourglass, enter the seconds, and the game scales the flow to your salt and printer. It then tells you how many grams to add or take out through the plug to hit the target.

## Print (src/print.js)

The hourglass is **one print**: floor on the bed, lower bulb, the neck, upper bulb, and a threaded collar at the top. The narrowest point of the neck is the hole, and the walls funnel into it at 45° or steeper, so nothing is left on a ledge (an earlier version used a flat washer, which held salt back and jammed). The outside of the neck is at least 15 mm across so it is not a weak point. Each end of the inside is at least 16 mm across for pouring.

The top is left open, so nothing needs support. A **flat screw-in plug** (knurled head) prints head-down on the same plate and closes it. The thread copies the screws in `../python3d` that print and turn: triangular, 3 mm pitch, 1.2 mm deep, **0.5 mm radial clearance**. Both parts have a plain 1.5 mm lead-in, so plug and collar line up before the threads meet. Under the collar's thread, a 45° ring narrows to the ridge tips, so the thread starts at full depth without a ledge. A test screws the plug in, in the computer: it checks the clearance at every depth on the way in and that more than two turns engage. Print in clear PETG or PLA with 1.6 mm walls.

Fill: pour the salt in through the opening and screw in the plug. To tune the time, take the plug out and add or remove salt. A printed hole is never exactly the size you asked for, and calibration takes care of that.

## Develop

- `npm test`: flow, shaping limits, crater and heap volumes, choking, closed meshes with no overhangs, and a search that proves every level has a three-star answer.
- `npm run build` bundles `src/` into `app.bundle.js` (works from `file://`).
- `npm run browser-check` shapes, runs, and turns over a glass in headless Chrome, saving screenshots to `artifacts/`. If Node can't start Chrome, start it yourself and set `CHROME_PROFILE`.

Next: sand-driven gadgets (paddle wheel, tipping cup, bell).
