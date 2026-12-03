// Timer challenges. Each fits a box (outside size, mm), runs for a target time,
// and may fix the hole or cap the filament.
export const LEVELS = [
  { id: 'half', name: 'Half a minute', target: 30, box: [70, 130], filament: 42,
    hint: 'Pull the glass walls out or in, drag the salt line, then press Space to turn it over.' },
  { id: 'minute', name: 'One minute', target: 60, box: [80, 150], filament: 65,
    hint: 'More salt needs more room, and the heap underneath must not reach the neck.' },
  { id: 'pocket', name: 'Pocket twenty', target: 20, box: [50, 106], hole: 4.0, filament: 35,
    hint: 'The hole is fixed. Fit 30 g of salt in a pocket-sized glass.' },
  { id: 'brush', name: 'Toothbrush', target: 120, box: [90, 170], hole: 4.0, filament: 106,
    hint: 'Two minutes through a 4 mm hole. The heap below can choke the neck.' },
  { id: 'tea', name: 'Tea steep', target: 180, box: [100, 190], filament: 136,
    hint: 'Three minutes. The smallest hole needs the least salt; salt jams below 4 mm.' },
  { id: 'egg', name: 'Soft-boiled egg', target: 300, box: [120, 220], filament: 194,
    hint: 'Five minutes in a kitchen-sized glass, on a filament budget.' },
];
export const FREE = { id: 'free', name: 'Free play', target: null, box: [150, 240], filament: Infinity,
  hint: 'No target. Make any timer you like and print it.' };

// Stars: 1 = runs empty (no choke) within 10 %, 2 = within 2 %, 3 = and on the filament budget.
export function stars(level, result, filamentGrams) {
  if (!level.target || result.choked) return 0;
  const err = Math.abs(result.time - level.target) / level.target;
  if (err > 0.10) return 0;
  if (err > 0.02) return 1;
  return filamentGrams <= level.filament ? 3 : 2;
}
