// Line icons from the mockups (24px grid, 1.7 stroke).
const P = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

export const LibraryIcon = () => (
  <svg {...P}>
    <path d="M4 4h4v16H4zM10 4h4v16h-4zM16.5 5l3.5-1 3 15-3.5 1z" />
  </svg>
);
export const SettingsIcon = () => (
  <svg {...P}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" />
  </svg>
);
export const SearchIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-4-4" />
  </svg>
);
export const LockIcon = () => (
  <svg {...P}>
    <rect x="5" y="10" width="14" height="10" rx="2" />
    <path d="M8 10V7a4 4 0 0 1 8 0v3" />
  </svg>
);
const icon = (d: string) => () => (
  <svg {...P}>
    <path d={d} />
  </svg>
);
export const BackIcon = icon('m15 18-6-6 6-6');
export const ForwardIcon = icon('m9 18 6-6-6-6');
export const ContentsIcon = icon('M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01');
export const TypeIcon = icon('M3 19 8 5l5 14M4.8 14h6.4M14 19l3.5-9 3.5 9M15.2 16h4.6');
export const PrevIcon = icon('M6 5v14M19 5 9 12l10 7z');
export const NextIcon = icon('M18 5v14M5 5l10 7-10 7z');
export const PlayIcon = icon('M7 4l13 8-13 8z');
export const PauseIcon = icon('M7 4h3v16H7zM14 4h3v16h-3z');
export const MinusIcon = icon('M5 12h14');
export const PlusIcon = icon('M12 5v14M5 12h14');
export const FitIcon = icon('M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5');
export const MoonIcon = icon('M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z');
export const CloseIcon = icon('M6 6l12 12M18 6 6 18');
export const PanelsIcon = icon('M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z');
export const BookIcon = icon('M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 21V5M8 7h7');
export const InfoIcon = icon('M12 8h.01M11 12h1v5h1M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z');
export const HeadphonesIcon = () => (
  <svg {...P}>
    <path d="M4 14v-2a8 8 0 0 1 16 0v2" />
    <rect x="3" y="14" width="5" height="7" rx="2" />
    <rect x="16" y="14" width="5" height="7" rx="2" />
  </svg>
);
export const BookmarkIcon = ({ filled = false }: { filled?: boolean }) => (
  <svg {...P} fill={filled ? 'currentColor' : 'none'}>
    <path d="M6 3h12v18l-6-4.5L6 21z" />
  </svg>
);
export const HighlightIcon = icon('m9 11-5 5v3h3l5-5M9 11l5-5 4 4-5 5M9 11l4 4M14 21h7');
export const PagesIcon = icon('M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z');
export const OfflineIcon = icon('M12 3v12m0 0-4-4m4 4 4-4M5 21h14M5 17v4M19 17v4');
export const ReadingIcon = icon('M12 6.5C10 5 7 4.5 3.5 4.5v14c3.5 0 6.5.5 8.5 2 2-1.5 5-2 8.5-2v-14c-3.5 0-6.5.5-8.5 2zM12 6.5v14');
export const MoreIcon = () => (
  <svg {...P} strokeWidth={3.2}>
    <path d="M5 12h.01M12 12h.01M19 12h.01" />
  </svg>
);
export const KeyIcon = () => (
  <svg {...P}>
    <circle cx="8.5" cy="9" r="4.5" />
    <path d="m12 12 8 8M16.5 16.5 19 14" />
  </svg>
);
/** Half dark, half light: switches the theme. */
export const ThemeIcon = () => (
  <svg {...P}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" />
  </svg>
);
export const TrashIcon = icon('M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3');
export const CopyIcon = icon('M9 9h11v11H9zM5 15H4V4h11v1');
/** Lines of text up to a ribbon: what has been read. */
export const SoFarIcon = icon('M4 5h16M4 10h16M4 15h7M15 14h5v7l-2.5-2-2.5 2z');
export const TranslateIcon = icon('M4 6h9M8.5 4v2M11 6c-1 4-3.5 6.5-7 8M6 9c1 2.5 3 4 5.5 5M12.5 20l4-9 4 9M14 17h5');
export const DictionaryIcon = icon('M5 5a2 2 0 0 1 2-2h12v15H7a2 2 0 0 0-2 2zM5 20a2 2 0 0 0 2 2h12v-4M9 8h6M9 12h4');
export const PencilIcon = icon('M4 20l1-4L16 5l3 3L8 19zM14 7l3 3');
export const SortIcon = icon('M4 6h9M4 12h7M4 18h5M17 5v14m0 0 3.5-3.5M17 19l-3.5-3.5');
export const ReturnIcon = icon('M9 14 4 9l5-5M4 9h10a6 6 0 0 1 6 6v4');
export const ScrollIcon = icon('M6 8h12v8H6zM6 4h12M6 20h12');
export const SpeakerIcon = icon('M5 10v4h3l5 4V6L8 10zM16 9.5a4 4 0 0 1 0 5M18.5 7a8 8 0 0 1 0 10');
export const RewindIcon = icon('M4 5v4.5h4.5M4.6 9.2A8.5 8.5 0 1 1 3.5 13');
export const AheadIcon = icon('M20 5v4.5h-4.5M19.4 9.2A8.5 8.5 0 1 0 20.5 13');
export const SleepIcon = icon('M12 4a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17M12 8v5l3 2');
export const FamilyIcon = icon('M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.6a3.5 3.5 0 0 1 0 5.8M17.5 14.4c2.4.7 4 2.7 4 5.6');
export const FlagIcon = icon('M6 21V4M6 5h11l-2 4 2 4H6');
export const SendIcon = icon('M12 19V5M6 11l6-6 6 6');
export const ClubIcon = icon('M4 5h11v8H9l-3.5 3v-3H4zM18 9h2v8h-1.5v3L15 17h-4');
export const CheckIcon = icon('m5 12.5 4.5 4.5L19 7.5');
export const PageIcon = icon('M6 3h12v18H6z');
export const TwoPagesIcon = icon('M4 4h16v16H4zM12 4v16');
export const DownloadIcon = icon('M12 4v11m0 0-4-4m4 4 4-4M5 20h14');
export const CropIcon = icon('M7 3v14h14M3 7h14v14');
