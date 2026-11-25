import type { MiniAppDescriptor } from '@/services/miniAppResolver';
import type { DeckCard } from '@/types/card';

interface SeedTemplate {
  title: string;
  summary: string;
  category: string;
  source: string;
  readTime: string;
  imageUrl?: string;
  imageAlt?: string;
  accentTone: string;
  miniApp?: MiniAppDescriptor;
}

const CARD_MEDIA = {
  architecture: {
    url: '/src/assets/images/card_architecture_light_1795614207293.jpg',
    alt: 'Concrete and glass gallery courtyard bathed in crisp morning light',
  },
  studio: {
    url: '/src/assets/images/card_studio_desk_1795614208912.jpg',
    alt: 'Minimalist industrial design workspace with calipers and linen notebook',
  },
  botanical: {
    url: '/src/assets/images/card_botanical_glasshouse_1795614214514.jpg',
    alt: 'Fern fronds inside a bright architectural glass conservatory',
  },
  horizon: {
    url: '/src/assets/images/card_coastal_horizon_1795614210394.jpg',
    alt: 'Calm northern sea horizon and smooth basalt stones at dawn',
  },
} as const;

const SEED_TEMPLATES: SeedTemplate[] = [
  {
    title: 'Focus Timer',
    summary: 'Local multi-file interval timer communicating live countdown state and sort requests.',
    category: 'Mini-App',
    source: 'HTML / CSS / JS',
    readTime: 'Local',
    accentTone: '#EAECEF',
    miniApp: {
      slug: 'focus-timer',
      entryFile: 'index.html',
      storage: 'bundled',
      filesLabel: '3 files',
    },
  },
  {
    title: 'Palette Mixer',
    summary: 'Local HSL color picker streaming selected hex swatches to the host app.',
    category: 'Mini-App',
    source: 'HTML / CSS / JS',
    readTime: 'Local',
    accentTone: '#E8ECEF',
    miniApp: {
      slug: 'color-mixer',
      entryFile: 'index.html',
      storage: 'bundled',
      filesLabel: '3 files',
    },
  },
  {
    title: 'Triage Checklist',
    summary: 'Local release readiness widget that unlocks a host priority sort action.',
    category: 'Mini-App',
    source: 'HTML / CSS / JS',
    readTime: 'Local',
    accentTone: '#E6EAF2',
    miniApp: {
      slug: 'quick-poll',
      entryFile: 'index.html',
      storage: 'bundled',
      filesLabel: '3 files',
    },
  },
  {
    title: 'Daylight geometry in civic courtyards',
    summary: 'Notes on pairing exposed board-formed concrete with deep vertical glazing so shadows track the workday.',
    category: 'Architecture',
    source: 'Field Archive',
    readTime: '3 min',
    imageUrl: CARD_MEDIA.architecture.url,
    imageAlt: CARD_MEDIA.architecture.alt,
    accentTone: '#E8ECEF',
  },
  {
    title: 'One-handed gesture ergonomics',
    summary: 'Keep primary actions within the lower thumb arc and trigger subtle haptic confirmation as cards cross the commit threshold.',
    category: 'Mobile UX',
    source: 'Design Notes',
    readTime: '2 min',
    imageUrl: CARD_MEDIA.studio.url,
    imageAlt: CARD_MEDIA.studio.alt,
    accentTone: '#EDEAE4',
  },
  {
    title: 'Replacing endless feeds with deliberate sorting',
    summary: 'Instead of passive vertical scrolling, require a small directional decision on each item so queues shrink instead of lingering.',
    category: 'Product',
    source: 'Pattern Library',
    readTime: '4 min',
    accentTone: '#E9ECE8',
  },
  {
    title: 'Passive humidity control in glasshouses',
    summary: 'How nineteenth-century iron-framed conservatories balanced cross-ventilation and thermal mass without active fans.',
    category: 'Botany',
    source: 'Field Archive',
    readTime: '5 min',
    imageUrl: CARD_MEDIA.botanical.url,
    imageAlt: CARD_MEDIA.botanical.alt,
    accentTone: '#E5EDE7',
  },
  {
    title: 'Offline-first Capacitor storage strategy',
    summary: 'Buffer the next twelve cards locally with IndexedDB or Preferences so sorting remains instant on flights and subways.',
    category: 'Engineering',
    source: 'Build Guide',
    readTime: '3 min',
    accentTone: '#E6EAF2',
  },
  {
    title: 'Acoustic quiet along northern shorelines',
    summary: 'Field recordings of low-frequency swell over wet basalt cobbles, useful as calm focus audio during deep work.',
    category: 'Soundscape',
    source: 'Audio Index',
    readTime: '2 min',
    imageUrl: CARD_MEDIA.horizon.url,
    imageAlt: CARD_MEDIA.horizon.alt,
    accentTone: '#E5EAEE',
  },
  {
    title: 'Tactile undo without modal friction',
    summary: 'Restore the last sorted card directly back onto the top of the pile with a single tap so rapid triage feels safe.',
    category: 'Interaction',
    source: 'Design Notes',
    readTime: '2 min',
    accentTone: '#EFECE6',
  },
  {
    title: 'Spring physics vs. fixed easing curves',
    summary: 'Release velocity should carry a card off-screen when flicked quickly, while gentle releases settle cleanly back to center.',
    category: 'Motion',
    source: 'Prototype Log',
    readTime: '3 min',
    accentTone: '#EAECEF',
  },
  {
    title: 'Batch replenishment thresholds',
    summary: 'Fetch the next page of items silently once fewer than eight cards remain in memory so the stack feels boundless.',
    category: 'Architecture',
    source: 'Build Guide',
    readTime: '4 min',
    accentTone: '#E9ECF0',
  },
  {
    title: 'Minimalist typography for fast scanning',
    summary: 'Pair one concise headline with a single unboxed metadata line so every card can be evaluated in under two seconds.',
    category: 'Typography',
    source: 'Pattern Library',
    readTime: '2 min',
    accentTone: '#ECEBE8',
  },
];

const INFINITE_MODIFIERS = [
  'Field edition',
  'Follow-up study',
  'Reference cut',
  'Archive entry',
  'Working draft',
  'Extended note',
];

/**
 * Generates an endless stream of cards in batches.
 * Replace this generator with your API pagination call when connecting a real backend.
 */
export function generateCardBatch(startSequence: number, count: number): DeckCard[] {
  const cards: DeckCard[] = [];

  for (let i = 0; i < count; i++) {
    const sequence = startSequence + i;
    const templateIndex = (sequence - 1) % SEED_TEMPLATES.length;
    const cycle = Math.floor((sequence - 1) / SEED_TEMPLATES.length);
    const template = SEED_TEMPLATES[templateIndex];

    const title =
      cycle === 0
        ? template.title
        : `${template.title} — ${INFINITE_MODIFIERS[(cycle + templateIndex) % INFINITE_MODIFIERS.length]}`;

    cards.push({
      id: `card-${sequence}`,
      sequence,
      title,
      summary: template.summary,
      category: template.category,
      source: template.source,
      readTime: template.readTime,
      imageUrl: template.imageUrl,
      imageAlt: template.imageAlt,
      accentTone: template.accentTone,
      miniApp: template.miniApp ? { ...template.miniApp } : undefined,
    });
  }

  return cards;
}
