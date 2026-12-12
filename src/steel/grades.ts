/**
 * Structural steel grades for hollow structural sections (tube) and for reinforcing plates.
 *
 * Values are the specified minimum yield stress Fy and tensile stress Fu, ksi. The design wall thickness
 * factor is AISC 360-22 B4.2: electric-resistance-welded (ERW) HSS is designed with 0.93 of the nominal
 * wall; ASTM A1085 has a tighter wall tolerance and is designed with the nominal wall.
 */

export interface SteelGrade {
  id: string;
  /** Short label, e.g. 'A500 Gr. C'. */
  label: string;
  /** Specification and what the numbers are. */
  description: string;
  /** Minimum specified yield and tensile stress, ksi. */
  Fy: number;
  Fu: number;
  /** Design wall thickness / nominal wall thickness (AISC 360 B4.2). */
  tdesFactor: number;
  /** Extra hint shown in the dropdown label, e.g. 'unmarked stock'. */
  note?: string;
  /** The values are typical supplier values, not a specification minimum (A513). */
  typical?: boolean;
}

/** Modulus of elasticity and shear modulus of steel, ksi (AISC 360 Table, E3 / Commentary). */
export const STEEL_E = 29000;
export const STEEL_G = 11200;
/** Unit weight of steel, lb per cubic foot (AISC Manual weights). */
export const STEEL_UNIT_WEIGHT = 490;

export const STEEL_GRADES: readonly SteelGrade[] = [
  {
    id: 'a500c',
    label: 'A500 Gr. C',
    description: 'ASTM A500 Grade C, rectangular shapes: Fy 50 ksi, Fu 62 ksi (the usual HSS grade in the US)',
    Fy: 50,
    Fu: 62,
    tdesFactor: 0.93,
  },
  {
    id: 'a500b',
    label: 'A500 Gr. B',
    description: 'ASTM A500 Grade B, rectangular shapes: Fy 46 ksi, Fu 58 ksi',
    Fy: 46,
    Fu: 58,
    tdesFactor: 0.93,
  },
  {
    id: 'a36',
    label: 'A36',
    description:
      'ASTM A36: Fy 36 ksi, Fu 58 ksi. Common at local steel yards; use it for unmarked stock of unknown grade. Tube is designed with 0.93 of the nominal wall (AISC 360-22 B4.2, ERW)',
    Fy: 36,
    Fu: 58,
    tdesFactor: 0.93,
    note: 'unmarked stock',
  },
  {
    id: 'a1085',
    label: 'A1085',
    description: 'ASTM A1085: Fy 50 ksi, Fu 65 ksi, tighter wall tolerance (designed with the nominal wall)',
    Fy: 50,
    Fu: 65,
    tdesFactor: 1,
  },
  {
    id: 'a513',
    label: 'A513 Type 1 (mech. tubing)',
    description:
      'ASTM A513 Type 1 electric-resistance-welded mechanical tubing, light-gauge small tubes. A513 specifies no minimum mechanical properties; Fy 32 ksi and Fu 45 ksi are typical supplier values for as-welded 1010 to 1020 tubing. Check the mill certificate',
    Fy: 32,
    Fu: 45,
    tdesFactor: 0.93,
    typical: true,
  },
];

export function getSteelGrade(id: string): SteelGrade {
  const g = STEEL_GRADES.find((x) => x.id === id);
  if (!g) throw new Error(`Unknown steel grade "${id}"`);
  return g;
}

export function isSteelGrade(id: string): boolean {
  return STEEL_GRADES.some((x) => x.id === id);
}

/** Plate grades for chord face reinforcing plates (doublers). */
export interface PlateGrade {
  id: string;
  label: string;
  Fy: number;
  Fu: number;
}

export const PLATE_GRADES: readonly PlateGrade[] = [
  { id: 'a36', label: 'A36', Fy: 36, Fu: 58 },
  { id: 'a572-50', label: 'A572 Gr. 50', Fy: 50, Fu: 65 },
];

export function getPlateGrade(id: string): PlateGrade {
  const g = PLATE_GRADES.find((x) => x.id === id);
  if (!g) throw new Error(`Unknown plate grade "${id}"`);
  return g;
}
