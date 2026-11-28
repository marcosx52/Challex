import type { IconName } from '@/components/ui/Icon';

export interface ChallengeCategory {
  key: string;
  name: string;
  color: string;
  icon: IconName;
  emoji: string;
  subtitle: string;
}

/** The 14-category catalog from the UX/UI spec, section 4.1. */
export const CHALLENGE_CATEGORIES: ChallengeCategory[] = [
  { key: 'fitness', name: 'Deporte', color: '#FF5A1F', icon: 'dumbbell', emoji: '💪', subtitle: 'Flexiones, abdominales, pesas' },
  { key: 'running', name: 'Running', color: '#FF8A50', icon: 'run', emoji: '🏃', subtitle: 'GPS · distancia · tiempo' },
  { key: 'dance', name: 'Baile', color: '#FF3D81', icon: 'music', emoji: '💃', subtitle: 'Coreos, baile, TikTok' },
  { key: 'photo', name: 'Foto', color: '#22D07A', icon: 'camera', emoji: '📷', subtitle: 'Foto creativa · fotografía' },
  { key: 'video', name: 'Video', color: '#E63C0A', icon: 'video', emoji: '🎬', subtitle: 'Edición, sketches, vlog' },
  { key: 'music', name: 'Música', color: '#8A4DFF', icon: 'music', emoji: '🎵', subtitle: 'Cover, instrumento, canto' },
  { key: 'art', name: 'Arte', color: '#FF2E66', icon: 'palette', emoji: '🎨', subtitle: 'Dibujo, pintura, diseño' },
  { key: 'cook', name: 'Cocina', color: '#F08A00', icon: 'flame', emoji: '🍳', subtitle: 'Recetas, técnicas, retos' },
  { key: 'gaming', name: 'Gaming', color: '#00E5FF', icon: 'gamepad', emoji: '🎮', subtitle: 'eSports, FIFA, Fortnite' },
  { key: 'habit', name: 'Hábito', color: '#3DCFFF', icon: 'shield', emoji: '✨', subtitle: 'Hábitos diarios y rachas' },
  { key: 'study', name: 'Estudio', color: '#6928E5', icon: 'book', emoji: '📚', subtitle: 'Lectura, idiomas, exámenes' },
  { key: 'social', name: 'Solidario', color: '#FF1B5C', icon: 'heart', emoji: '❤️', subtitle: 'Causas y acción positiva' },
  { key: 'city', name: 'Ciudad', color: '#FF6BCB', icon: 'pin', emoji: '📍', subtitle: 'Lugares y rutas urbanas' },
  { key: 'trivia', name: 'Trivia', color: '#FFC93D', icon: 'bolt', emoji: '⚡', subtitle: 'Preguntas y conocimiento' },
];

export const CATEGORY_BY_KEY: Record<string, ChallengeCategory> = Object.fromEntries(
  CHALLENGE_CATEGORIES.map((category) => [category.key, category]),
);
