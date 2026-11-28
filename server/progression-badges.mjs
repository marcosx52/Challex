/**
 * Badges and rank frames, both derived from progression the app already has.
 *
 * Nothing here is a stored flag or a separate award: each badge is a predicate
 * over real data, which is what keeps the badge wall honest. A badge that
 * cannot be evaluated right now reports `available: false` and the client says
 * so rather than showing a locked tile that might be wrong.
 */

/** The six rank frames from the design spec (4.2), with the level each starts at. */
const RANKS = [
  { key: 'novice', label: 'NOVATO', color: '#7A8295', glow: 'rgba(122,130,149,0.3)', minLevel: 1 },
  { key: 'competitor', label: 'COMPETIDOR', color: '#3DCFFF', glow: 'rgba(61,207,255,0.4)', minLevel: 5 },
  { key: 'pro', label: 'PRO', color: '#8A4DFF', glow: 'rgba(138,77,255,0.45)', minLevel: 14 },
  { key: 'elite', label: 'ELITE', color: '#FF2E66', glow: 'rgba(255,46,102,0.5)', minLevel: 20 },
  { key: 'legend', label: 'LEYENDA', color: '#FFC93D', glow: 'rgba(255,201,61,0.55)', minLevel: 30 },
  { key: 'champion', label: 'CAMPEÓN', color: '#FF6B1F', glow: 'rgba(255,107,31,0.6)', minLevel: 40 },
];

export function rankForLevel(level) {
  let current = RANKS[0];
  for (const rank of RANKS) {
    if (level >= rank.minLevel) current = rank;
  }
  return current;
}

/**
 * Badges the progression endpoint can evaluate from the summary alone are part
 * of the same catalogue as the rest, so the client gets one list.
 */
const FROM_SUMMARY = [
  {
    id: 'constancia',
    name: 'Constancia',
    description: '7 días seguidos con actividad',
    icon: 'fire',
    rarity: 'common',
    stat: 'longestStreak',
    required: 7,
  },
  {
    id: 'leyenda_local',
    name: 'Leyenda local',
    description: 'Llegá al nivel 20',
    icon: 'crown',
    rarity: 'epic',
    stat: 'level',
    required: 20,
  },
  {
    id: 'campeon',
    name: 'Campeón',
    description: 'Llegá al nivel 40',
    icon: 'medal',
    rarity: 'legendary',
    stat: 'level',
    required: 40,
  },
];

/**
 * The full catalogue, including the badges that need per-user activity counts.
 * The stats query lives in `progression-stats.mjs`; a badge whose stats are
 * missing is reported as unavailable rather than as locked.
 */
export const BADGE_CATALOG = [
  {
    id: 'primer_reto',
    name: 'Primer reto',
    description: 'Publicá tu primer reto',
    icon: 'sword',
    rarity: 'common',
    stat: 'challengesPublished',
    required: 1,
  },
  ...FROM_SUMMARY.map(({ progress, ...rest }) => rest),
  {
    id: 'duelos_directos',
    name: 'Duelos directos',
    description: 'Aceptá 5 duelos',
    icon: 'shield',
    rarity: 'rare',
    stat: 'challengesAccepted',
    required: 5,
  },
  {
    id: 'ganador',
    name: 'Ganador',
    description: 'Ganá 10 duelos',
    icon: 'medal',
    rarity: 'rare',
    stat: 'duelsWon',
    required: 10,
  },
  {
    id: 'jurado',
    name: 'Jurado',
    description: 'Emití 25 votos',
    icon: 'verified',
    rarity: 'rare',
    stat: 'votesCast',
    required: 25,
  },
  {
    id: 'imparable',
    name: 'Imparable',
    description: 'Ganá 10 duelos seguidos',
    icon: 'bolt',
    rarity: 'epic',
    stat: 'winStreak',
    required: 10,
  },
  {
    id: 'primera_sangre',
    name: 'Primera sangre',
    description: 'Ganá tu primer duelo',
    icon: 'sword',
    rarity: 'common',
    stat: 'duelsWon',
    required: 1,
  },
  {
    // Winning because nobody could separate the two proofs is a different thing
    // from winning on the evidence, so it gets its own badge rather than
    // counting toward the ones that mean "you were right".
    id: 'azucarero',
    name: 'Azucarero',
    description: 'Ganá un duelo por sorteo',
    icon: 'dice',
    rarity: 'common',
    stat: 'duelsWonByDraw',
    required: 1,
  },
  {
    id: 'dados_de_fuego',
    name: 'Dados de fuego',
    description: 'Ganá 5 duelos por sorteo',
    icon: 'dice',
    rarity: 'rare',
    stat: 'duelsWonByDraw',
    required: 5,
  },
  {
    id: 'juez',
    name: 'Juez',
    description: 'Ganá 3 duelos con los votos de los demás',
    icon: 'verified',
    rarity: 'rare',
    stat: 'duelsWonJudged',
    required: 3,
  },
  {
    id: 'verdugo',
    name: 'Verdugo',
    description: 'Ganá 25 duelos con los votos de los demás',
    icon: 'crown',
    rarity: 'epic',
    stat: 'duelsWonJudged',
    required: 25,
  },
];

export const BADGE_RARITIES = {
  common: { label: 'Común', color: '#8A95A5', glow: 'rgba(138,149,165,0.3)' },
  rare: { label: 'Rara', color: '#3DCFFF', glow: 'rgba(61,207,255,0.4)' },
  epic: { label: 'Épica', color: '#8A4DFF', glow: 'rgba(138,77,255,0.45)' },
  legendary: { label: 'Legendaria', color: '#FFC93D', glow: 'rgba(255,201,61,0.5)' },
  mythic: { label: 'Mítica', color: '#FF2E66', glow: 'rgba(255,46,102,0.6)' },
};
