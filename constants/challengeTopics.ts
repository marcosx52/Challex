import { CHALLENGE_CATEGORIES } from './challengeCategories';

/**
 * Compatibility view of the 14-category catalog for screens that still read the
 * old `shortLabel` shape. New code should import from `@/constants/challengeCategories`.
 */
export const challengeTopics = CHALLENGE_CATEGORIES.map((category) => ({
  id: category.key,
  label: category.name,
  shortLabel: category.name,
  emoji: category.emoji,
  color: category.color,
  icon: category.icon,
  subtitle: category.subtitle,
}));

export { CHALLENGE_CATEGORIES, CATEGORY_BY_KEY } from './challengeCategories';
export type { ChallengeCategory } from './challengeCategories';
