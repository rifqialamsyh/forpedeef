const PATHS = {
  select: 'M5 3l12 8-5.5 1.2L9 18z',
  text: 'M4 5V3.5h12V5M10 3.5v13M7.5 16.5h5',
  sign: 'M2.5 13C5.5 5 8.5 4 8.5 7.500S6 15 8 13.500s3-5 4.500-4.500-.5 4 1 4 2-1.500 4-1.500M2.500 17h15',
  pen: 'M3 17l1-4L13.500 3.500l3 3L7 16zM11.500 5.500l3 3',
  highlight: 'M6 11l6.500-7.500 4 3.500L10 14.500zM6 11l4 3.500-1.500 1.500H5zM3 18h14',
  box: 'M3 4.500h14v11H3z',
  cover: 'M3 4.500h14v11H3zM3 11l6.500-6.500M4.500 15.500l11-11M11 15.500l6-6',
  undo: 'M7 4L3 8l4 4M3 8h8.500a4.500 4.500 0 010 9H8',
  redo: 'M13 4l4 4-4 4M17 8H8.500a4.500 4.500 0 000 9H12',
  left: 'M4 4v4h4M4.500 8a6.500 6.500 0 111 6.500',
  right: 'M16 4v4h-4M15.500 8a6.500 6.500 0 10-1 6.500',
  trash: 'M3.500 5.500h13M8 5.500v-2h4v2M5.500 5.500l.7 11h7.600l.7-11',
  plus: 'M10 4v12M4 10h12',
  minus: 'M4 10h12',
  previous: 'M12 5l-5 5 5 5',
  next: 'M8 5l5 5-5 5',
  left4: 'M16 10H4M8.500 5.500L4 10l4.500 4.500',
  right4: 'M4 10h12M11.500 5.500L16 10l-4.500 4.500',
  up4: 'M10 16V4M5.500 8.500L10 4l4.500 4.500',
  down4: 'M10 4v12M5.500 11.500L10 16l4.500-4.500',
  move: 'M10 2.500v15M2.500 10h15M7.500 5L10 2.500 12.500 5M7.500 15l2.500 2.500 2.500-2.500M5 7.500L2.500 10 5 12.500M15 7.500l2.500 2.500-2.500 2.500',
  lock: 'M5 9h10v7.500H5zM7 9V6.500a3 3 0 016 0V9',
  alert: 'M10 3l8 14H2zM10 8v4.500M10 14.500v.5',
  close: 'M5 5l10 10M15 5L5 15',
  copies: 'M7 7h9.500v10H7zM4 13.500V3.500h9.500',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
