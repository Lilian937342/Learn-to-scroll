import type { MiniAppDescriptor } from '@/services/miniAppResolver';

export type SwipeDirection = 'up' | 'right' | 'down' | 'left';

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
  miniApp?: MiniAppDescriptor;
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
    label: 'Skip',
    actionHint: 'Dismiss item',
    shortcut: '←',
    color: '#DC2626',
    softBg: '#FEF2F2',
    borderColor: '#FECACA',
    textColor: '#B91C1C',
  },
};
