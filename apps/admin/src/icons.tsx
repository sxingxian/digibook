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
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" />
  </svg>
);
export const LockIcon = ({ size }: { size?: number }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" style={size ? { width: size, height: size } : undefined}>
    <rect x="5" y="10" width="14" height="10" rx="2" />
    <path d="M8 10V7a4 4 0 0 1 8 0v3" />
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
