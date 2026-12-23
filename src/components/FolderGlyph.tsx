// ArcMD internal/app/folderglyph.go:16-146 —— 文件夹 glyph（Arc 的双面板文件夹，Cra MIT 画法）。
// 16 DIP 宽、20 DIP 高；闭合 p=0、打开 p=1 两个静态姿态（ArcMD 用 250ms 铰链动画在两者间转）。
const FOLDER_SIDE = 16;
const FOLDER_PERSPECTIVE = 0.0029129464;

type Pt = { x: number; y: number };

function panelPoint(x: number, y: number, h: number, tilt: number, p: number): [number, number] {
  const up = h - y;
  const a = (tilt * p * Math.PI) / 180;
  const yy = up * Math.cos(a);
  let z = up * Math.sin(a);
  const b = (32 * p * Math.PI) / 180;
  let xx = x * Math.cos(b) - z * Math.sin(b);
  z = x * Math.sin(b) + z * Math.cos(b);
  xx += 3 * p;
  const s = 1 / (1 - z * FOLDER_PERSPECTIVE);
  return [xx * s, h - yy * s];
}

function folderPath(points: Pt[], corners: boolean[], tilt: number, panelH: number, dy: number, p: number): string {
  const w = FOLDER_SIDE;
  const r = Math.round(w / 7);
  const oy = 2;
  const proj = (q: Pt): [number, number] => {
    const [x, y] = panelPoint(q.x, q.y - dy, panelH, tilt, p);
    return [x, oy + y + dy];
  };
  const dist = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y);
  const n = points.length;
  const parts: string[] = [];
  for (let i = 0; i < n; i += 1) {
    const q = points[i];
    if (corners[i]) {
      const prev = points[(i + n - 1) % n];
      const next = points[(i + 1) % n];
      const dp = dist(q, prev);
      const dn = dist(q, next);
      const from = { x: q.x + ((prev.x - q.x) * r) / dp, y: q.y + ((prev.y - q.y) * r) / dp };
      const to = { x: q.x + ((next.x - q.x) * r) / dn, y: q.y + ((next.y - q.y) * r) / dn };
      const [fx, fy] = proj(from);
      const [cx, cy] = proj(q);
      const [tx, ty] = proj(to);
      parts.push(`${i === 0 ? "M" : "L"}${fx.toFixed(2)} ${fy.toFixed(2)}`);
      parts.push(`Q${cx.toFixed(2)} ${cy.toFixed(2)} ${tx.toFixed(2)} ${ty.toFixed(2)}`);
      continue;
    }
    const [x, y] = proj(q);
    parts.push(`${i === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  parts.push("Z");
  return parts.join(" ");
}

/** 文件夹 glyph：open 时是打开姿态（ArcMD folderGlyph 的 p=1），否则闭合（p=0）。 */
export function FolderGlyph({ open }: { open: boolean }) {
  const p = open ? 1 : 0;
  const w = FOLDER_SIDE;
  const h = FOLDER_SIDE;
  const tabH = Math.round(h * 0.25);
  const t = Math.floor(tabH / 1.5);
  const back = folderPath(
    [{ x: 0, y: 0 }, { x: 0.41 * w, y: 0 }, { x: 0.58 * w, y: t }, { x: w, y: t }, { x: w, y: h }, { x: 0, y: h }],
    [true, false, false, true, true, true],
    28,
    h,
    0,
    p,
  );
  const fh = h - tabH;
  const front = folderPath(
    [{ x: 0, y: tabH }, { x: w, y: tabH }, { x: w, y: h }, { x: 0, y: h }],
    [true, true, true, true],
    -30,
    fh,
    tabH,
    p,
  );
  const shade = 0.2 + 0.8 * p;
  return (
    <svg className="kn-folder-glyph" width={16} height={20} viewBox="0 0 16 20" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="kn-folder-back-shade" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity={(0.36 * shade).toFixed(3)} />
        </linearGradient>
        <linearGradient id="kn-folder-front-shade" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity={(0.15 * p).toFixed(3)} />
        </linearGradient>
      </defs>
      <path d={back} fill="var(--kn-folder-back, #6cbad9)" stroke="var(--kn-folder-outline, #2b7bc8)" strokeWidth={1.25} strokeLinejoin="round" />
      <path d={back} fill="url(#kn-folder-back-shade)" />
      <path d={front} fill="var(--kn-folder-front, #a8d8f0)" stroke="var(--kn-folder-outline, #2b7bc8)" strokeWidth={1.25} strokeLinejoin="round" />
      {p > 0 && <path d={front} fill="url(#kn-folder-front-shade)" />}
    </svg>
  );
}
