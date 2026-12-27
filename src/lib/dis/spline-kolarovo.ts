// SplineDrafts v2911. From the start of ND1_11 toward KO_K1, with CY1
// diverging for Veselé. The ND reference is the same platform as the
// Teriakovce survey. Halts use the midpoint of the two PlatformEndSigns.
// Triples are metres, grade in per mille and route limit. Preserve CY1's
// 40 km/h JOP limit separately from the 50 km/h board on the branch.
export const kolarovoStart = 351.96;
export const kolarovoPoints = [
  'Nadezdovo',
  'Chym',
  'vadan',
  'Vesele',
  'mytna',
  'stefanovo',
  'Kolarovo',
];
export const kolarovoSurvey: [number, number, number][][] = [
  // Nadeždovo – odb. Chým
  [[2222.13, 0, 100]],
  // odb. Chým – Vadaň
  [
    [41.7, 0, 40],
    [87.92, 0, 100],
    [53.2, 1.071, 100],
    [392.92, -0.005, 100],
    [53.2, -1.034, 100],
    [153.17, 0, 100],
    [18.48, 2.002, 100],
    [121.08, 0, 100],
    [18.48, -2.002, 100],
    [161.56, 0, 100],
    [35.28, 1.077, 100],
    [125.77, 0, 100],
    [33.1, -1.077, 100],
  ],
  // Vadaň – Veselé
  [
    [2.18, -1.077, 100],
    [108.92, 0, 100],
    [39.2, 0.969, 100],
    [112.45, 0, 100],
    [39.2, -0.969, 100],
    [64.69, 0.572, 100],
    [297.19, 0, 100],
    [47.04, -0.787, 100],
    [101.08, 0, 100],
    [42, 0.905, 100],
    [117.93, 0, 100],
    [42, -0.905, 100],
    [218.96, 0, 100],
    [49.56, 0.969, 100],
    [158.39, 0, 100],
    [49.56, -0.969, 100],
    [575.39, 0, 100],
  ],
  // Veselé – Mýtna
  [
    [707.84, 0, 100],
    [54.6, 0.348, 100],
    [484.42, 0, 100],
    [54.6, -0.348, 100],
    [117.87, 0, 100],
  ],
  // Mýtna – Štefanovo
  [
    [105.85, 0, 100],
    [19.04, 1.943, 100],
    [352.85, 0, 100],
    [19.04, -1.943, 100],
    [478.24, 0, 100],
    [46.2, 0.801, 100],
    [323.21, 0, 100],
    [46.2, -0.801, 100],
    [276.66, 0, 100],
    [23.8, 1.555, 100],
    [98.4, 0, 100],
    [23.8, -1.555, 100],
    [356.33, 0, 100],
  ],
  // Štefanovo – Kolárovo
  [
    [673.81, 0, 100],
    [54.88, 0.346, 100],
    [349.41, 0, 100],
    [98.01, -0.194, 100],
    [56.28, 0.675, 100],
    [517.12, -0.004, 100],
    [56.28, -0.64, 100],
    [593.46, 0, 100],
  ],
];

// Directional TrackSpeedSign chainages on this path. Ignore the boards
// across the second track, 9 m away. Start at 80 at either terminus.
export const toKolarovo: [number, number][] = [
  [905.42, 100],
  [2692.7, 50],
  [3361.79, 70],
  [6159.18, 80],
];
export const toNadezdovo: [number, number][] = [
  [11556.98, 80],
  [6159.44, 70],
  [3361.87, 50],
  [2504.95, 100],
];
