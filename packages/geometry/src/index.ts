export {
  add,
  angleOf,
  cross,
  distance,
  dot,
  EPSILON,
  equals,
  fromAngle,
  length,
  lerp,
  negate,
  normalize,
  normalizeAngle,
  perp,
  rotate,
  scale,
  sub,
  type Vec2,
} from "./vec2";
export {
  closestPointOnSegment,
  intersectLines,
  intersectSegments,
  projectParameter,
  type LineHit,
  type SegmentProjection,
} from "./lines";
export {
  area,
  centroid,
  containsPoint,
  isCounterClockwise,
  isSelfIntersecting,
  perimeter,
  removeDuplicatePoints,
  signedArea,
  toCounterClockwise,
  type Polygon,
} from "./polygon";
export { triangulate } from "./triangulate";
export { poleOfInaccessibility } from "./label";
export { extrudePolygon, isClosedMesh, meshVolume, type MeshData, type PrismMeshData } from "./extrude";
export {
  extrudeRegion,
  intersectPolygons,
  regionArea,
  regionRings,
  subtractPolygons,
  triangulateRegion,
  unionPolygons,
  type Region,
} from "./regions";
export { planarUVs } from "./uv";
export { silhouette, type SilhouetteOptions } from "./silhouette";
export {
  straightSkeleton,
  type SkeletonArc,
  type SkeletonFace,
  type SkeletonNode,
  type StraightSkeleton,
} from "./skeleton";
