/* 16x16 pixel-grid sprites rendered as crisp SVG rects (viewBox 0 0 16 16)
 * Species keys match src/state/petConfig.js directly:
 *   bitbot | mochicat | sprout | kurobear
 */

export const PALETTE = {
  K: '#111114', // body
  B: '#242429', // outline
  L: '#B8FF3B', // acid-lime
  l: '#B8FF3B', // acid-lime (lowercase alias for eye glints)
  W: '#F4F4F0', // bone white
  D: '#0A0A0B', // obsidian
  H: '#3E3E48', // hardware gray
};

export const SPRITES = {
  bitbot: {
    name: 'Bit-Bot',
    desc: 'CRT monitor bot · huge eyes',
    rows: [
      '................',
      '.......LL.......',
      '.......L........',
      '....BBBBBBBB....',
      '....BKKKKKKB....',
      '....BKKKKKKB....',
      '....BKWWKWWB....',
      '....BKlWKlWB....',
      '....BKDllDKB....',
      '....BKKKKKKB....',
      '....BBBBBBBB....',
      '......BKKB......',
      '....BBBBBBBB....',
      '................',
      '................',
      '................',
    ],
  },
  mochicat: {
    name: 'Mochi-Cat',
    desc: 'black cat · lime pupils',
    rows: [
      '................',
      '..BB........BB..',
      '..BKB......BKB..',
      '..BKKB....BKKB..',
      '..BKKBBBBBBKKB..',
      '..BKKKKKKKKKKB..',
      '..BKKKKKKKKKKB..',
      '..BKKLLKKLLKKB..',
      '..BKKLLKKLLKKB..',
      '..BKKKKKKKKKKB..',
      '..BKKKKDDKKKKB..',
      '..BKKKKKKKKKKB..',
      '..BBBBBBBBBBBB..',
      '................',
      '................',
      '................',
    ],
  },
  sprout: {
    name: 'Sprout',
    desc: 'forest ghost · bouncy leaf',
    rows: [
      '......LL........',
      '.....BBBBBB.....',
      '....BWWWWWWB....',
      '....BWWWWWWB....',
      '....BWDWWDWB....',
      '....BWWWWWWB....',
      '....BWWDDWWB....',
      '....BWWWWWWB....',
      '....BWWWWWWB....',
      '....BBBBBBBB....',
      '....BB....BB....',
      '................',
      '................',
      '................',
      '................',
      '................',
    ],
  },
  kurobear: {
    name: 'Kuro-Bear',
    desc: 'sleepy bear · headphones',
    rows: [
      '................',
      '................',
      '...BB......BB...',
      '..BKKB....BKKB..',
      '..BKKBBBBBBKKB..',
      '..BKKKKKKKKKKB..',
      '.BHHKDDKKDDKHHB.',
      '.BHHKKKKKKKKHHB.',
      '.BKKKKKKKKKKKKB.',
      '.BKKKKDDKKKKKKB.',
      '.BKKKKKKKKKKKKB.',
      '.BBBBBBBBBBBBBB.',
      '................',
      '................',
      '................',
      '................',
    ],
  },
};

export const LEAF_ROWS = [
  '..LL....',
  '.LLLL...',
  '..LL....',
  '...L....',
];

export const FILE_ROWS = [
  '................',
  '.....BBBBBB.....',
  '.....BKKKKB.....',
  '.....BKKKKBWB...',
  '.....BKKKKBWB...',
  '.....BKKKKBB....',
  '.....BKKKKKB....',
  '.....BLLKLLB....',
  '.....BKKKKKB....',
  '.....BKKKKKB....',
  '.....BKKKKKB....',
  '.....BKKKKKB....',
  '.....BBBBBBBB...',
  '................',
  '................',
  '................',
];

export const FOLDER_ROWS = [
  '................',
  '................',
  '..BBBB..........',
  '..BKKKBBBBBBB...',
  '..BKKKKKKKKKB...',
  '..BKKKKKKKKKB...',
  '..BKKLLLLLLKB...',
  '..BKKKKKKKKKB...',
  '..BKKKKKKKKKB...',
  '..BKKKKKKKKKB...',
  '..BKKKKKKKKKB...',
  '..BBBBBBBBBBB...',
  '................',
  '................',
  '................',
  '................',
];

export const HEADPHONE_ROWS = [
  '................',
  '.....BBBBBB.....',
  '...BB......BB...',
  '..BHHB....BHHB..',
  '..BHLB....BLHB..',
  '..BHHB....BHHB..',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
];

export function PixelSprite({ rows, palette = PALETTE, className }) {
  const rects = [];
  rows.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      const fill = palette[ch];
      if (fill) {
        rects.push(<rect key={`${x}-${y}`} x={x} y={y} width="1.02" height="1.02" fill={fill} />);
      }
    });
  });
  return (
    <svg className={className} viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true">
      {rects}
    </svg>
  );
}
