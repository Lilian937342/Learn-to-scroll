export type SwipeDirection = 'up' | 'right' | 'down' | 'left';

export type ReviewRating = 1 | 2 | 3 | 4;

export const REVIEW_RATINGS: readonly ReviewRating[] = [1, 2, 3, 4] as const;

export const RATING_LABELS: Record<ReviewRating, string> = {
  1: 'Again',
  2: 'Hard',
  3: 'Good',
  4: 'Easy',
};

export const DEFAULT_DIRECTION_RATINGS: Record<SwipeDirection, ReviewRating> = {
  left: 1,
  down: 2,
  right: 3,
  up: 4,
};

export function isReviewRating(value: unknown): value is ReviewRating {
  return value === 1 || value === 2 || value === 3 || value === 4;
}

export function parseReviewRating(value: unknown): ReviewRating | null {
  if (isReviewRating(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value.trim());
    if (isReviewRating(parsed)) return parsed;
  }
  return null;
}

export interface DeckCard {
  id: string;
  sequence: number;
  title: string;
  summary: string;
  category: string;
  source: string;
  readTime: string;
  imageUrl?: string;
  imageAlt?: string;
  accentTone: string;
  bridgeSummary?: string;
  subjectId?: string;
  subjectName?: string;
  deckSubfolder?: string;
  deckData?: Record<string, unknown>;
}

export interface SortedEntry {
  card: DeckCard;
  direction: SwipeDirection;
  sortedAt: number;
}

export interface DirectionMeta {
  direction: SwipeDirection;
  rating: ReviewRating;
  label: string;
  actionHint: string;
  shortcut: string;
  color: string;
  softBg: string;
  borderColor: string;
  textColor: string;
}

export const DIRECTIONS: SwipeDirection[] = ['up', 'right', 'down', 'left'];

export const DIRECTION_CONFIG: Record<SwipeDirection, DirectionMeta> = {
  up: {
    direction: 'up',
    rating: DEFAULT_DIRECTION_RATINGS.up,
    label: 'Priority',
    actionHint: 'Act on next',
    shortcut: '↑',
    color: '#2563EB',
    softBg: '#EFF6FF',
    borderColor: '#BFDBFE',
    textColor: '#1D4ED8',
  },
  right: {
    direction: 'right',
    rating: DEFAULT_DIRECTION_RATINGS.right,
    label: 'Keep',
    actionHint: 'Save to deck',
    shortcut: '→',
    color: '#059669',
    softBg: '#ECFDF5',
    borderColor: '#A7F3D0',
    textColor: '#047857',
  },
  down: {
    direction: 'down',
    rating: DEFAULT_DIRECTION_RATINGS.down,
    label: 'Later',
    actionHint: 'Park for review',
    shortcut: '↓',
    color: '#D97706',
    softBg: '#FFFBEB',
    borderColor: '#FDE68A',
    textColor: '#B45309',
  },
  left: {
    direction: 'left',
    rating: DEFAULT_DIRECTION_RATINGS.left,
    label: 'Skip',
    actionHint: 'Dismiss item',
    shortcut: '←',
    color: '#DC2626',
    softBg: '#FEF2F2',
    borderColor: '#FECACA',
    textColor: '#B91C1C',
  },
};
