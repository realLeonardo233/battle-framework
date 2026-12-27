/** Tiny inline SVG icons (no asset files, they inherit the text colour). */
const base = { width: '1em', height: '1em', viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true } as const;

export const ShieldIcon = () => (
  <svg {...base}>
    <path d="M12 2 4 5v6c0 5 3.4 9.3 8 11 4.6-1.7 8-6 8-11V5l-8-3Z" />
  </svg>
);
export const SwordIcon = () => (
  <svg {...base}>
    <path d="M14.5 3H21v6.5L10 20.5l-2-2-3 3-2.5-2.5 3-3-2-2L14.5 3Z" />
  </svg>
);
export const BoltIcon = () => (
  <svg {...base}>
    <path d="M13 2 4 14h6l-1 8 9-12h-6l1-8Z" />
  </svg>
);
export const StarIcon = () => (
  <svg {...base}>
    <path d="m12 2 2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.2 5.9 20.6l1.4-6.8L2.2 9.1l6.9-.8L12 2Z" />
  </svg>
);
export const HeartIcon = () => (
  <svg {...base}>
    <path d="M12 21s-8-5.2-8-11a4.6 4.6 0 0 1 8-3 4.6 4.6 0 0 1 8 3c0 5.800-8 11-8 11Z" />
  </svg>
);
export const SkullIcon = () => (
  <svg {...base}>
    <path d="M12 2a9 9 0 0 0-9 9c0 3 1.500 5 3 6v3h3v-2h2v2h2v-2h2v2h3v-3c1.500-1 3-3 3-6a9 9 0 0 0-9-9Zm-3.500 9a2 2 0 1 1 0 4 2 2 0 0 1 0-4Zm7 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z" />
  </svg>
);
