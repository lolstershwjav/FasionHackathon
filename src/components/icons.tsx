// Custom line icons: one stroke weight, rounded ends.
import type { Category } from '../types';

type P = { size?: number };

const base = (size = 24) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
});

export const ShirtIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M8.5 3 4 5.4 2.5 10l3.2 1.3V21h12.6v-9.7l3.2-1.3L20 5.4 15.5 3c-.6 1.6-1.9 2.5-3.5 2.5S9.1 4.6 8.5 3Z" />
  </svg>
);

export const JeansIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M6 3h12l1 18h-5.2L12 10.5 10.2 21H5L6 3Z" />
    <path d="M6.2 6.5h11.6" />
    <path d="M12 6.5v4" />
    <path d="M8.5 6.5c0 1.6-.8 2.5-2.3 2.7M15.5 6.5c0 1.6.8 2.5 2.3 2.7" />
  </svg>
);

export const TopHatIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M7 16V4.5c0-.6.4-1 1-1h8c.6 0 1 .4 1 1V16" />
    <path d="M7 12.5h10" />
    <path d="M2.5 16.5c1.8 1.6 5 2.5 9.5 2.5s7.7-.9 9.5-2.5" />
  </svg>
);

export const AccessoriesIcon = ({ size }: P) => (
  <svg {...base(size)}>
    {/* watch */}
    <rect x="2.5" y="9.5" width="7" height="7" rx="2" />
    <path d="M4.3 9.5V6h3.4v3.5M4.3 16.5V20h3.4v-3.5" />
    <path d="M6 11.6v1.6l1.1.8" />
    {/* necklace */}
    <path d="M12.5 4c0 4.8 2.4 8.3 4.5 8.3S21.5 8.8 21.5 4" />
    <circle cx="17" cy="15.2" r="2" />
  </svg>
);

export const SparkleIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M11 3.5 12.8 9l5.2 1.8-5.2 1.8L11 18l-1.8-5.4L4 10.8 9.2 9 11 3.5Z" />
    <path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z" />
  </svg>
);

export const CameraIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M4 8h3l1.6-2.5h6.8L17 8h3c.6 0 1 .4 1 1v9c0 .6-.4 1-1 1H4c-.6 0-1-.4-1-1V9c0-.6.4-1 1-1Z" />
    <circle cx="12" cy="13" r="3.5" />
  </svg>
);

export const ShuffleIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M3 7h3.5c4 0 6.5 10 11 10H21" />
    <path d="M3 17h3.5c1.6 0 2.8-1.5 3.9-3.4M13.6 10.4C14.7 8.5 15.9 7 17.5 7H21" />
    <path d="m18.5 4.5 2.5 2.5-2.5 2.5M18.5 14.5l2.5 2.5-2.5 2.5" />
  </svg>
);

export const SaveIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M6.5 3.5h11c.6 0 1 .4 1 1V21L12 16.8 5.5 21V4.5c0-.6.4-1 1-1Z" />
  </svg>
);

export const SearchIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <circle cx="10.5" cy="10.5" r="6" />
    <path d="m15 15 5.5 5.5" />
  </svg>
);

export const BackIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M14.5 6 8.5 12l6 6" />
  </svg>
);

export const UmbrellaIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M3 12a9 9 0 0 1 18 0H3Z" />
    <path d="M12 12v6.5a2 2 0 0 1-4 0" />
  </svg>
);

export const MoonIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
  </svg>
);

export const SunIcon = ({ size }: P) => (
  <svg {...base(size)}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" />
  </svg>
);

export const CATEGORY_ICON: Record<Category, (p: P) => JSX.Element> = {
  top: ShirtIcon,
  bottom: JeansIcon,
  hat: TopHatIcon,
  acc: AccessoriesIcon,
};
