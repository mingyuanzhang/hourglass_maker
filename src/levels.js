// Timer challenges. Each fits a box (outside size, mm), runs for a target time,
// and may fix the washer hole or cap the filament.
export const LEVELS = [
  { id: 'half', name: 'Half a minute', target: 30, box: [70, 110], filament: 16,
    hint: 'Pull the glass walls out or in, drag the salt line, then press Space to turn it over.' },
  { id: 'minute', name: 'One minute', target: 60, box: [60, 110], filament: 22,
    hint: 'More salt needs more room, and the heap underneath must not reach the neck.' },
  { id: 'pocket', name: 'Pocket minute', target: 60, box: [48, 86], washer: 3.0, filament: 33,
    hint: 'The hole is fixed. Fit 37 g of salt in a pocket-sized glass.' },
  { id: 'brush', name: 'Toothbrush', target: 120, box: [56, 104], washer: 2.6, filament: 36,
    hint: 'Two minutes through a 2.6 mm hole. Flat shoulders keep salt; the heap below can choke.' },
  { id: 'tea', name: 'Tea steep', target: 180, box: [70, 130], filament: 40,
    hint: 'Three minutes. A smaller hole needs less salt, but below 2.4 mm salt can jam.' },
  { id: 'egg', name: 'Soft-boiled egg', target: 300, box: [80, 140], filament: 52,
    hint: 'Five minutes in a kitchen-sized glass, on a filament budget.' },
];
export const FREE = { id: 'free', name: 'Free play', target: null, box: [110, 180], filament: Infinity,
  hint: 'No target. Make any timer you like and print it.' };

// Stars: 1 = runs empty (no choke) within 10 %, 2 = within 2 %, 3 = and on the filament budget.
export function stars(level, result, filamentGrams) {
  if (!level.target || result.choked) return 0;
  const err = Math.abs(result.time - level.target) / level.target;
  if (err > 0.10) return 0;
  if (err > 0.02) return 1;
  return filamentGrams <= level.filament ? 3 : 2;
}
