/** Nairobi at midnight: KICC, Times Tower, UAP Old Mutual and Britam towers, drawn as silhouettes with a few lit windows. */
const BLOCKS = [
  [0, 70, 92], [66, 46, 136], [118, 78, 74], [190, 52, 158], [246, 60, 106], [306, 40, 84], [470, 44, 78],
  [516, 60, 52], [574, 48, 66], [620, 70, 40], [688, 52, 58], [738, 64, 44], [800, 46, 62], [844, 70, 48], [912, 46, 74],
  [1020, 34, 92], [1120, 60, 104], [1176, 52, 78], [1226, 74, 134], [1298, 44, 170], [1340, 100, 88],
];
const H = 300;
const rnd = (i: number, n: number) => { const v = Math.sin(i * 91.17 + n * 47.53) * 43758.5453; return v - Math.floor(v); };

function windows(id: number, x: number, w: number, top: number, bottom: number) {
  const out: React.ReactNode[] = [];
  for (let y = top + 9, r = 0; y < bottom - 8; y += 10, r++)
    for (let cx = x + 7, c = 0; cx < x + w - 8; cx += 9, c++)
      if (rnd(id * 100 + r, c) > 0.74) out.push(<rect key={`${id}-${r}-${c}`} x={cx} y={y} width="3" height="4" opacity={0.35 + rnd(r, c + id) * 0.55} />);
  return out;
}

export function NairobiSkyline() {
  return (
    <svg className="lp-skyline" viewBox={`0 0 1440 ${H}`} preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
      <g fill="#0a1124">
        {BLOCKS.map(([x, w, h]) => <rect key={x} x={x} y={H - h} width={w} height={h} />)}
      </g>
      <g fill="#060a17">
        {/* KICC: round tower with its wide revolving crown, and the cone of the amphitheatre */}
        <g transform="translate(-160 0)"><path d="M584 300V130h-7l-6-9v-9l9-6h50l9 6v9l-6 9h-7v170zM592 106l4-9h18l4 9zM604 97V72h2v25z" />
        <path d="M640 300l14-46h26l16 46z" /></g>
        {/* Times Tower */}
        <path transform="translate(312 0)" d="M752 300V112h8V98h34v14h8v188zM776 98V70h2v28z" />
        {/* UAP Old Mutual Tower */}
        <path transform="translate(-126 0)" d="M480 300V96l12-20h26l8 14v210z" />
        {/* Britam Tower: tapering prism and tall mast */}
        <path transform="translate(56 0)" d="M898 300l8-200 26-34 24 34 8 200zM930 66V14h3v52z" />
      </g>
      <g fill="#ffcf7a">
        {/* no lights in the middle, where the countdown sits */}
        {BLOCKS.map(([x, w, h], i) => (x > 500 && x < 910 ? null : windows(i, x, w, H - h, H)))}
        {windows(40, 426, 38, 132, H)}{windows(41, 1065, 48, 114, H)}{windows(42, 356, 42, 98, H)}{windows(43, 964, 46, 104, H)}
        <circle cx="445" cy="71" r="2" fill="#e0524c" /><circle cx="1089" cy="69" r="2" fill="#e0524c" /><circle cx="987.5" cy="13" r="2" fill="#e0524c" />
      </g>
    </svg>
  );
}
