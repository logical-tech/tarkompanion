import type { Plate, Round } from "../shared/types.ts";

/** Health of the chest */
const CHEST = 85;
/** After so many shots nobody is counting any more */
export const MOST = 30;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** How much a plate still resists with this percentage of it left. Worn plates hold better than one would think. */
const resistance = (plate: Plate, left: number) => ((121 - 5000 / (45 + 2 * left)) * plate.class) / 10;

/** Chance to go through, from 0 to 1 */
function chance(penetration: number, holds: number) {
  if (penetration >= holds) return clamp(1 + penetration / (0.9 * holds - penetration) / 100, 0, 1);
  return penetration > holds - 15 ? clamp((0.4 * (holds - penetration - 15) ** 2) / 100, 0, 1) : 0;
}

/**
 *  How a fight goes on average, with every shot in the chest of somebody healthy, behind a new plate or behind nothing.
 *  Shots can be a fraction, to tell close rounds apart. Stopped are those the plate holds.
 */
export function fight(round: Round, plate: Plate | null) {
  let health = CHEST;
  let durability = plate?.durability ?? 0;
  let stopped = 0;
  const { penetration, pellets } = round;
  for (let fired = 0; fired < MOST * pellets; fired++) {
    let loss = round.damage;
    let through = 1;
    if (plate) {
      const holds = resistance(plate, (durability / plate.durability) * 100);
      through = chance(penetration, holds);
      const slowed = round.damage * clamp(penetration / (holds + 12), 0.6, 1);
      const blow = round.damage * plate.blunt * clamp(1 - 0.03 * (holds - penetration), 0.2, 1);
      loss = slowed * through + blow * (1 - through);
      const ratio = penetration / (plate.class * 10);
      const wear = penetration * (round.armorDamage / 100) * plate.destructibility;
      durability = Math.max(0, durability - Math.max(1, wear * (through * clamp(ratio, 0.5, 0.9) + (1 - through) * clamp(ratio, 0.6, 1.1))));
    }
    const part = loss > 0 ? Math.min(1, health / loss) : 1;
    stopped += ((1 - through) * part) / pellets;
    health -= loss;
    if (health <= 0) return { shots: (fired + part) / pellets, stopped };
  }
  return { shots: Infinity, stopped };
}
