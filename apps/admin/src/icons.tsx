// Line icons from the admin mockup (24px grid, 1.7 stroke).
const P = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, 'aria-hidden': true } as const;

export const OverviewIcon = () => (
  <svg {...P}>
    <rect x="3" y="3" width="7" height="9" rx="1.5" />
    <rect x="14" y="3" width="7" height="5" rx="1.5" />
    <rect x="14" y="12" width="7" height="9" rx="1.5" />
    <rect x="3" y="16" width="7" height="5" rx="1.5" />
  </svg>
);
export const UsersIcon = () => (
  <svg {...P}>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c1.9.7 3.1 2.5 3.5 5.2" />
  </svg>
);
export const AuditIcon = () => (
  <svg {...P}>
    <path d="M4 5h16M4 10h16M4 15h10M4 20h7" />
    <circle cx="18" cy="18" r="3" />
  </svg>
);
export const SettingsIcon = () => (
  <svg {...P}>
    <path d="M4 7h9M19 7h1M4 17h1M11 17h9" />
    <circle cx="16" cy="7" r="2.6" />
    <circle cx="8" cy="17" r="2.6" />
  </svg>
);
export const MoreIcon = () => (
  <svg {...P} strokeWidth={3} strokeLinecap="round">
    <path d="M5 12h.01M12 12h.01M19 12h.01" />
  </svg>
);
export const ChevronIcon = () => (
  <svg {...P} className="chev">
    <path d="m9 6 6 6-6 6" />
  </svg>
);
export const UpDownIcon = () => (
  <svg {...P}>
    <path d="m8 9 4-4 4 4M8 15l4 4 4-4" />
  </svg>
);
export const SearchIcon = () => (
  <svg {...P}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4 4" />
  </svg>
);
export const CloseIcon = () => (
  <svg {...P}>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);
export const UpIcon = () => (
  <svg {...P}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </svg>
);
export const PlansIcon = () => (
  <svg {...P}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M3 10h18M7 15h4" />
  </svg>
);
export const PublishedIcon = () => (
  <svg {...P}>
    <path d="M5 4a2 2 0 0 1 2-2h12v16H7a2 2 0 0 0-2 2zM5 20a2 2 0 0 0 2 2h12v-4M12 13V6m0 0L9 9m3-3 3 3" />
  </svg>
);
export const ReportsIcon = () => (
  <svg {...P}>
    <path d="M6 21V4M6 5h11l-2 4 2 4H6" />
  </svg>
);
export const FilesIcon = () => (
  <svg {...P}>
    <path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5z" />
    <path d="m4 7.5 8 4.5 8-4.5M12 12v9" />
  </svg>
);
export const PlayIcon = () => (
  <svg {...P}>
    <path d="M7 4.5v15l12-7.5z" />
  </svg>
);
export const StopIcon = () => (
  <svg {...P}>
    <rect x="6" y="6" width="12" height="12" rx="2" />
  </svg>
);
