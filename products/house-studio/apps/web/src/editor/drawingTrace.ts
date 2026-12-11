import { closestPointOnSegment, distance, type Vec2 } from "@keystone/geometry";
import type { FoundWall } from "../domain/linework";
import type { TraceSnap } from "./snapping";
import type { DrawingAnalysis } from "./underlayDrawings";

/**
 * Snapping to a CAD drawing (ADR 0011), in its local frame (mm). The walls found in its linework offer their
 * corners, ends and centrelines like a traced picture; the linework itself offers its vertices, crossings and
 * lines, exactly.
 *
 * A wall's corner counts as nearer than it is by half the wall's thickness, so a click inside a junction
 * takes the centreline corner and a click on a face corner takes that.
 */
export function traceLinework(analysis: DrawingAnalysis, p: Vec2, radius: number): TraceSnap | null {
  const { walls, corners, ends } = analysis.walls;
  const line = (w: FoundWall): readonly [Vec2, Vec2] => [w.start, w.end];
  const through = (q: Vec2) => walls.filter((w) => closestPointOnSegment(q, w.start, w.end).distance <= 1);

  let best: { snap: TraceSnap; score: number } | null = null;
  const consider = (snap: TraceSnap, score: number) => {
    if (!best || score < best.score) best = { snap, score };
  };
  for (const [list, kind] of [
    [corners, "corner"],
    [ends, "end"],
  ] as const) {
    for (const q of list) {
      const d = distance(p, q);
      if (d > radius + 300) continue;
      const meeting = through(q);
      if (!meeting.length) continue;
      const thickness = Math.max(...meeting.map((w) => w.thickness));
      if (d > radius + 0.75 * thickness) continue;
      consider(
        {
          point: q,
          kind,
          line: line(meeting[0]!),
          thickness,
          ...(meeting[1] ? { other: line(meeting[1]) } : {}),
        },
        Math.max(0, d - thickness / 2),
      );
    }
  }
  const vertex = analysis.index.vertex(p, radius);
  if (vertex)
    consider(
      { point: vertex.point, kind: "point", line: [vertex.segment.a, vertex.segment.b] },
      distance(p, vertex.point),
    );
  const crossing = analysis.index.crossing(p, radius);
  if (crossing) {
    const [s, t] = crossing.segments;
    consider(
      { point: crossing.point, kind: "crossing", line: [s.a, s.b], other: [t.a, t.b] },
      distance(p, crossing.point),
    );
  }
  if (best) return (best as { snap: TraceSnap }).snap;

  // Along a wall's centreline: anywhere inside the wall, or near its centreline.
  let along: { snap: TraceSnap; d: number } | null = null;
  for (const w of walls) {
    const hit = closestPointOnSegment(p, w.start, w.end);
    if (hit.distance > Math.max(radius, w.thickness / 2)) continue;
    if (!along || hit.distance < along.d)
      along = {
        snap: { point: hit.point, kind: "centre", line: line(w), thickness: w.thickness },
        d: hit.distance,
      };
  }
  if (along) return along.snap;
  const on = analysis.index.nearest(p, radius);
  return on ? { point: on.point, kind: "line", line: [on.segment.a, on.segment.b] } : null;
}
