import type { IconName } from '@/components/ui/Icon';

export interface ChallengeCategory {
  key: string;
  name: string;
  color: string;
  icon: IconName;
  emoji: string;
  subtitle: string;
}

/** The three categories: Cuerpo, Ingenio and Bardo. */
export const CHALLENGE_CATEGORIES: ChallengeCategory[] = [
  { key: 'cuerpo', name: 'Cuerpo', color: '#FF5A1F', icon: 'dumbbell', emoji: '💪', subtitle: 'Deporte y físico' },
  { key: 'ingenio', name: 'Ingenio', color: '#8A4DFF', icon: 'bolt', emoji: '🧠', subtitle: 'Trivia, habilidad y creatividad' },
  { key: 'bardo', name: 'Bardo', color: '#FF3D81', icon: 'sparkles', emoji: '🤪', subtitle: 'Social, humor y retos absurdos' },
];

export const CATEGORY_BY_KEY: Record<string, ChallengeCategory> = Object.fromEntries(
  CHALLENGE_CATEGORIES.map((category) => [category.key, category]),
);

/** The 14 old keys and the category each became (same table as migration 0027). */
export const LEGACY_CATEGORY_MAP: Record<string, string> = {
  fitness: 'cuerpo', running: 'cuerpo', dance: 'cuerpo', habit: 'cuerpo',
  trivia: 'ingenio', study: 'ingenio', photo: 'ingenio', video: 'ingenio',
  music: 'ingenio', art: 'ingenio', cook: 'ingenio', gaming: 'ingenio',
  social: 'bardo', city: 'bardo',
};

/** The current key for any key, old or new; null when unknown. */
export function normalizeCategoryKey(key: string | undefined | null): string | null {
  if (!key) return null;
  if (CATEGORY_BY_KEY[key]) return key;
  return LEGACY_CATEGORY_MAP[key] ?? null;
}
