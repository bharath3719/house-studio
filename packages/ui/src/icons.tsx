const paths = {
  // A wall corner with a door swinging in it: the plan symbol everyone reads as "building".
  logo: "M4 20V4h16M4 12h8a8 8 0 0 1-8 8",
  cursor: "M5 3.5 19.5 10l-6.3 2.2L11 18.5z",
  wall: "M3 5.5h18v13H3zM3 9.8h18M3 14.2h18M8 5.5v4.3M15 5.5v4.3M11.5 9.8v4.4M6 14.2v4.3M17 14.2v4.3",
  cube: "M12 2.8 3.8 7.3v9.4l8.2 4.5 8.2-4.5V7.3zM3.8 7.3 12 11.8l8.2-4.5M12 11.8v9.4",
  door: "M3.5 20.5h17M6.5 20.5v-17h11v17M14.3 12.2h.4",
  window: "M4.5 4.5h15v15h-15zM12 4.5v15M4.5 12h15",
  undo: "M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  redo: "m15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13",
  save: "M5 3.5h11l3.5 3.5v13.5H5zM8 3.5V9h7.5V3.5M8 20.5v-6.5h8v6.5",
  open: "M3.5 7a2 2 0 0 1 2-2h3.8l2 2.2h7.2a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z",
  newFile: "M14 3.5H6.5a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V8zM14 3.5V8h4.5M12 11v6M9 14h6",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13.5h10L18 7M9 7V4h6v3",
  gauge: "M4.5 17.5a7.5 7.5 0 1 1 15 0M12 17.5l3.5-5.5",
  frame: "M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4",
  plus: "M12 5v14M5 12h14",
  layers: "M12 3.5 3 8l9 4.5L21 8zM3 12l9 4.5 9-4.5M3 16l9 4.5 9-4.5",
  eye: "M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12zM12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z",
  dimension: "M4 7.5v10M20 7.5v10M4 14h16M2.5 15.5l3-3M18.5 15.5l3-3",
  arrowUp: "M12 19V5M6.5 10.5 12 5l5.5 5.5",
  arrowDown: "M12 5v14M6.5 13.5 12 19l5.5-5.5",
  close: "M6 6l12 12M18 6 6 18",
  copy: "M8.5 8.5h11v11h-11zM15.5 8.5V4.5h-11v11h4",
  flip: "M12 3.5v17M8.5 7 4 12l4.5 5M15.5 7l4.5 5-4.5 5",
  roof: "M2.5 13.5 12 5.5l9.5 8M5 16.5l7-5.9 7 5.9M2.5 13.5 5 16.5M21.5 13.5 19 16.5",
  rotate: "M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5V9H15",
  stair: "M3.5 20.5h4v-4h4v-4h4v-4h5M3.5 20.5V17M20.5 8.5V4",
  paint: "M4.5 4h12v5h-12zM16.5 6.5h3v5H11v3M10 14.5h2v6h-2z",
  sofa: "M5 11V7.5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2V11M3 11h3.5v3.5h11V11H21v6H3zM5 17v2M19 17v2",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8",
  bulb: "M9 17.5h6M10 20.5h4M12 3.5a6 6 0 0 0-3.6 10.8c.4.3.6.8.6 1.3v1.9h6v-1.9c0-.5.2-1 .6-1.3A6 6 0 0 0 12 3.5z",
  compass: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 6.5l2.5 5.5h-5zM9.5 12l2.5 5.5 2.5-5.5",
  chevronDown: "m6.5 9.5 5.5 5.5 5.5-5.5",
  chevronRight: "m9.5 6.5 5.5 5.5-5.5 5.5",
  sidebar: "M4 5h16v14H4zM9.5 5v14M6 8.5h1.5M6 11.5h1.5",
  sidebarClose: "M4 5h16v14H4zM9.5 5v14M16 9.5 13.5 12l2.5 2.5",
  import: "M12 3.5v11M7.5 10 12 14.5 16.5 10M4 15.5v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3",
  export: "M12 14.5v-11M7.5 8 12 3.5 16.5 8M4 15.5v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3",
  image: "M4 5h16v14H4zM4 16l4.5-4.5 3.5 3.5 2.5-2.5 5.5 5M15.2 8.8h.1",
  ruler: "M3.5 16.5 16.5 3.5l4 4-13 13zM7 13l2 2M9.5 10.5l1.5 1.5M12 8l2 2M14.5 5.5l1.5 1.5",
  move: "M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3",
  help: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM9.6 9.4a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.6M12 16.6h.01",
  keyboard: "M3 6.5h18v11H3zM6.5 10h1M10 10h1M13.5 10h1M17 10h1M7.5 14h9",
  shield: "M12 3.5 4.5 6.5V12c0 4.2 3.2 7.6 7.5 8.5 4.3-.9 7.5-4.3 7.5-8.5V6.5z",
  check: "m5 12.5 4.5 4.5L19 7.5",
  menu: "M4 7h16M4 12h16M4 17h16",
} as const;

export type IconName = keyof typeof paths;

export interface IconProps {
  name: IconName;
  size?: number;
  /** Accessible label. Omit for decorative icons next to visible text or inside labelled buttons. */
  title?: string;
}

export function Icon({ name, size = 18, title }: IconProps) {
  return (
    <svg
      className="ui-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <path d={paths[name]} />
    </svg>
  );
}
