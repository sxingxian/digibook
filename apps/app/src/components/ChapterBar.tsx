/** The book as its chapters: read ones filled, the ribbon at your place. A slider lies over it, so it can be dragged or moved with the arrow keys. */
export function ChapterBar({ starts, at, onSeek }: { starts: number[]; at: number; onSeek: (f: number) => void }) {
  const edges = [...starts.filter((f) => f < 0.9999), 1];
  // Very long books would turn into dust; they get one plain bar.
  const parts = edges.length > 2 && edges.length <= 70 ? edges.slice(0, -1).map((f, i) => [f, edges[i + 1]!] as const) : [[0, 1] as const];
  return (
    <div className="chapters">
      {parts.map(([a, b]) => (
        <span key={a} style={{ flexGrow: b - a }} data-here={at >= a && at < b}>
          <i style={{ width: `${Math.min(1, Math.max(0, (at - a) / (b - a || 1))) * 100}%` }} />
        </span>
      ))}
      <s style={{ left: `${at * 100}%` }} />
      <input type="range" aria-label="Position in book" aria-valuetext={`${Math.round(at * 100)}%`} min={0} max={1} step={0.001} value={at} onChange={(e) => onSeek(Number(e.target.value))} />
    </div>
  );
}
