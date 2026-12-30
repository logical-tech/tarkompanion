/** Covers all there is to paint */
export const quadCode = `#version 300 es
void main() {
  gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0, 0.0, 1.0);
}`;

/** What was measured, for whoever asks. Places are in metres from the top left corner of the map. */
const reading = `
precision highp float;
precision highp int;
precision highp usampler2D;
precision highp sampler2D;

uniform usampler2D uSheet, uCover, uWide, uUnder;
uniform sampler2D uGround;
uniform int uKind;
uniform ivec2 uOrigin, uSize, uWideOrigin, uWideSize, uGroundSize;
uniform vec2 uPixel, uWidePixel;
uniform float uLow, uWideLow, uUnit, uFloor, uGroundCell;
uniform bool uHasCover, uTrees;
/** Standing up, what is slim is not part of the ground: it is drawn as boxes */
uniform bool uHasUnder;
/** Pixels painted, or points of a net, for each pixel measured, on each side */
uniform float uFactor;

const int ROAD = 3;
const int WATER = 9;
const int ROCK = 13;

struct Spot { float height; int what; float caster; };

int footing(Spot spot) { return min(spot.what & 31, 13); }
bool isTerrain(Spot spot) { return (spot.what & 32) != 0; }
bool isWall(Spot spot) { return (spot.what & 64) != 0; }
bool isBelow(Spot spot) { return (spot.what & 128) != 0; }

Spot look(vec2 at) {
  ivec2 place = ivec2(floor(at / uPixel)) - uOrigin;
  uvec4 found;
  float low = uLow;
  if (all(greaterThanEqual(place, ivec2(0))) && all(lessThan(place, uSize))) {
    found = texelFetch(uSheet, place, 0);
    if (uHasUnder) found.rg = texelFetch(uUnder, place, 0).rg;
  } else {
    place = ivec2(floor(at / uWidePixel)) - uWideOrigin;
    if (any(lessThan(place, ivec2(0))) || any(greaterThanEqual(place, uWideSize))) return Spot(-9999.0, 0, -9999.0);
    found = texelFetch(uWide, place, 0);
    low = uWideLow;
  }
  return Spot(float(found.r) * uUnit + low, int(found.g), float(uTrees ? found.a : found.b) * uUnit + low);
}

/** Weights of the pixel a place is in and of those at its sides, for a place from -0.5 to 0.5 from its middle */
vec3 weigh(float part) {
  return vec3(0.5 * (0.5 - part) * (0.5 - part), 0.75 - part * part, 0.5 * (0.5 + part) * (0.5 + part));
}

bool isAlike(Spot one, Spot other) {
  if (isTerrain(one) != isTerrain(other) || isWall(one) != isWall(other) || isBelow(one) != isBelow(other)) return false;
  if (!isTerrain(one) && footing(one) != footing(other)) return false;
  return abs(one.height - other.height) < max(isTerrain(one) ? 0.6 : 0.3, uPixel.x * 1.2);
}

/** Like look, but the things around vote for what is here, so an edge runs smoothly between the pixels instead of along them */
Spot find(vec2 at) {
  Spot near = look(at);
  if (uFactor < 1.5) return near;
  vec2 cell = at / uPixel;
  vec2 middle = floor(cell) + 0.5;
  vec3 across = weigh(cell.x - middle.x);
  vec3 down = weigh(cell.y - middle.y);
  Spot others[9];
  float weights[9];
  float same = 0.0;
  float height = 0.0;
  int best = -1;
  for (int index = 0; index < 9; index++) {
    ivec2 shift = ivec2(index % 3, index / 3);
    float weight = across[shift.x] * down[shift.y];
    others[index] = near;
    if (index != 4) others[index] = look((middle + vec2(shift - 1)) * uPixel);
    weights[index] = weight;
    if (isAlike(near, others[index])) {
      same += weight;
      height += weight * others[index].height;
    } else if (best < 0 || weight > weights[best]) best = index;
  }
  if (best >= 0 && same < 0.5) {
    float rest = 0.0;
    float sum = 0.0;
    for (int index = 0; index < 9; index++) {
      if (!isAlike(others[best], others[index])) continue;
      rest += weights[index];
      sum += weights[index] * others[index].height;
    }
    if (rest > same) return Spot(sum / rest, others[best].what, others[best].caster);
  }
  return Spot(height / same, near.what, near.caster);
}

/** How much leaves and water there are here, from 0 to 1, and how high */
void coverAt(vec2 at, float height, out vec2 leaves, out vec2 water) {
  leaves = vec2(0.0);
  water = vec2(0.0);
  if (!uHasCover) return;
  // Looked at on the first of every two pixels
  vec2 cell = (at / uPixel - vec2(uOrigin) - 0.5) * 0.5;
  vec2 middle = floor(cell + 0.5);
  vec3 across = weigh(cell.x - middle.x);
  vec3 down = weigh(cell.y - middle.y);
  ivec2 last = (uSize + 1) / 2 - 1;
  for (int index = 0; index < 9; index++) {
    ivec2 shift = ivec2(index % 3, index / 3);
    uvec4 found = texelFetch(uCover, clamp(ivec2(middle) + shift - 1, ivec2(0), last), 0);
    float top = float(found.r) * uUnit + uLow;
    if (found.g == 0u || top <= height) continue;
    float weight = across[shift.x] * down[shift.y];
    if (int(found.g) == WATER) water += vec2(weight, weight * top);
    else leaves += vec2(weight, weight * top);
  }
  if (leaves.x > 0.0) leaves.y /= leaves.x;
  if (water.x > 0.0) water.y /= water.x;
}

/** A thin wall between two points of a net is not to be missed */
bool hasWall(vec2 at, float reach) {
  for (int index = 0; index < 9; index++) if (isWall(look(at + vec2(index % 3 - 1, index / 3 - 1) * reach))) return true;
  return false;
}

float groundAt(vec2 at) {
  vec2 cell = at / (uWidePixel * uGroundCell) - 0.5;
  ivec2 first = ivec2(floor(cell));
  vec2 part = cell - vec2(first);
  ivec2 last = uGroundSize - 1;
  float a = texelFetch(uGround, clamp(first, ivec2(0), last), 0).r;
  float b = texelFetch(uGround, clamp(first + ivec2(1, 0), ivec2(0), last), 0).r;
  float c = texelFetch(uGround, clamp(first + ivec2(0, 1), ivec2(0), last), 0).r;
  float d = texelFetch(uGround, clamp(first + ivec2(1, 1), ivec2(0), last), 0).r;
  return mix(mix(a, b, part.x), mix(c, d, part.x), part.y);
}

/** What things and walls stand on. A part of a floor may lie much lower than the rest of it. */
float baseAt(Spot here, vec2 at) {
  if (uKind != 1) return groundAt(at);
  return footing(here) != 0 && !isBelow(here) && here.height < uFloor - 2.0 ? here.height : uFloor;
}

/** Spots of any size, from 0 to 1 */
float dice(ivec2 at) {
  uvec2 mixed = uvec2(at) * uvec2(1597334677u, 3812015801u);
  uint one = (mixed.x ^ mixed.y) * 1597334677u;
  return float(one ^ (one >> 15)) / 4294967295.0;
}
float spots(vec2 at) {
  ivec2 first = ivec2(floor(at));
  vec2 part = fract(at);
  part = part * part * (3.0 - 2.0 * part);
  return mix(mix(dice(first), dice(first + ivec2(1, 0)), part.x), mix(dice(first + ivec2(0, 1)), dice(first + ivec2(1, 1)), part.x), part.y);
}
`;

/** From what was measured to colours. Edges between things are drawn as curves, finer than the pixels that were measured. */
export const paintCode = `#version 300 es
${reading}
/** What is painted, in pixels measured, and the size of the picture */
uniform vec4 uCrop;
uniform vec2 uPicture;
uniform vec3 uInk[14];
uniform vec3 uRoof, uThing, uWall, uLeaves, uLine, uContour, uUnseen;
uniform vec3 uRamp[4];
uniform vec2 uRange;
uniform bool uHasRamp;
uniform float uRoofing;

uniform vec2 uSun;
uniform float uSunSlope, uShadow, uReach, uRelief, uBrightness, uSaturation;
uniform bool uContours, uEdges, uWaterDepth, uGrain, uCrowns;

out vec4 color;

/** Up towards the right and towards the bottom, for each metre. A sudden step is an edge, not a slope. */
vec2 slopeOf(vec2 at, Spot here) {
  float height = here.height;
  // Heights are whole centimetres: looked at from nearer, a gentle slope would show as stripes
  bool isSoft = isTerrain(here);
  vec2 reach = max(uPixel, vec2(isSoft ? 1.1 : 0.4));
  vec2 slope = vec2(0.0);
  for (int axis = 0; axis < 2; axis++) {
    vec2 way = axis == 0 ? vec2(reach.x, 0.0) : vec2(0.0, reach.y);
    float rise = 0.0;
    float count = 0.0;
    for (int side = -1; side <= 1; side += 2) {
      Spot next = look(at + way * float(side));
      float change = (next.height - height) * float(side);
      if ((next.what & 31) == 0 || isTerrain(next) != isSoft || abs(change) > (isSoft ? 1.6 : 0.8)) continue;
      rise += change;
      count += 1.0;
    }
    if (count > 0.0) slope[axis] = rise / count / reach[axis];
  }
  return slope;
}

/** Between the middles of the pixels around, those of the same thing */
vec2 slopeAt(vec2 at, Spot here) {
  if (uFactor < 1.5) return slopeOf(at, here);
  vec2 cell = at / uPixel - 0.5;
  vec2 first = floor(cell);
  vec2 part = cell - first;
  vec2 sum = vec2(0.0);
  float total = 0.0;
  for (int index = 0; index < 4; index++) {
    vec2 shift = vec2(index & 1, index >> 1);
    vec2 middle = (first + shift + 0.5) * uPixel;
    Spot next = look(middle);
    if (!isAlike(here, next)) continue;
    vec2 near = mix(1.0 - part, part, shift);
    float weight = near.x * near.y + 0.0001;
    sum += slopeOf(middle, next) * weight;
    total += weight;
  }
  return total > 0.0 ? sum / total : vec2(0.0);
}

float lightOf(vec2 slope) {
  return 1.0 + uRelief * clamp(-dot(slope, uSun) / uSunSlope * 0.55, -0.45, 0.32);
}

float casterAt(vec2 at) {
  if (uFactor < 1.5) return look(at).caster;
  vec2 cell = at / uPixel - 0.5;
  vec2 first = floor(cell);
  vec2 part = cell - first;
  vec2 middle = (first + 0.5) * uPixel;
  float top = mix(look(middle).caster, look(middle + vec2(uPixel.x, 0.0)).caster, part.x);
  float bottom = mix(look(middle + vec2(0.0, uPixel.y)).caster, look(middle + uPixel).caster, part.x);
  return mix(top, bottom, part.y);
}

/** Along the way to the sun, how much of it is hidden. Far from what hides it the edge is softer. */
float shadowAt(vec2 at, float height) {
  if (uShadow <= 0.0) return 0.0;
  float pixel = min(uPixel.x, uPixel.y);
  float far = pixel * 1.5;
  float most = 0.0;
  for (int step = 0; step < 220; step++) {
    if (far > uReach || most >= 1.0) break;
    float over = casterAt(at + uSun * far) - height - 0.3 - far * uSunSlope;
    most = max(most, over / (0.2 + far * 0.06));
    far += max(pixel, far * 0.03);
  }
  return min(most, 1.0);
}

/** On the higher side of a step down */
bool isEdge(vec2 at, Spot here, float drop) {
  // A line as thick as a coarse pixel would hide what it goes around
  vec2 reach = clamp(uPixel, uPixel / uFactor, max(uPixel / uFactor, vec2(0.16)));
  for (int index = 0; index < 4; index++) {
    vec2 way = index == 0 ? vec2(1.0, 0.0) : index == 1 ? vec2(-1.0, 0.0) : index == 2 ? vec2(0.0, 1.0) : vec2(0.0, -1.0);
    Spot next = find(at + way * reach);
    if ((next.what & 31) == 0 || here.height - next.height > drop) return true;
  }
  return false;
}

vec3 rampAt(float height) {
  float part = clamp((height - uRange.x) / (uRange.y - uRange.x), 0.0, 1.0) * 3.0;
  return part < 1.0 ? mix(uRamp[0], uRamp[1], part) : part < 2.0 ? mix(uRamp[1], uRamp[2], part - 1.0) : mix(uRamp[2], uRamp[3], part - 2.0);
}

/** From -1 to 1, in spots down to the size of what is painted */
float grainAt(vec2 at) {
  if (!uGrain) return 0.0;
  float pixel = uPixel.x / uFactor;
  float sum = 0.0;
  float size = 1.9;
  float weight = 0.4;
  for (int turn = 0; turn < 4; turn++) {
    sum += (spots(at / size + float(turn) * 17.0) * 2.0 - 1.0) * weight * smoothstep(1.0, 2.5, size / pixel);
    size *= 0.36;
    weight *= 0.85;
  }
  return sum;
}

float grainOf(int foot) {
  return foot == ROAD ? 0.05 : foot == 1 || foot == 2 ? 0.17 : foot == 5 || foot == 11 ? 0.15 : foot == ROCK ? 0.12 : 0.045;
}

/**
 *  The game keeps the kinds of ground in squares of about a metre. All those around vote, the nearer the more, and the winner
 *  takes most of the place: patches and roads get round edges.
 */
vec3 terrainAt(vec2 at, Spot here) {
  float votes[14];
  for (int index = 0; index < 14; index++) votes[index] = 0.0;
  float stride = max(1.0, floor(0.4 / uPixel.x + 0.5));
  float wide = max(0.55, uPixel.x * 0.8);
  vec2 middle = (floor(at / uPixel) + 0.5) * uPixel;
  float total = 0.0;
  for (int row = -3; row <= 3; row++) {
    for (int column = -3; column <= 3; column++) {
      vec2 place = middle + vec2(column, row) * stride * uPixel;
      Spot next = look(place);
      if (footing(next) == 0 || !isTerrain(next)) continue;
      vec2 far = (place - at) / wide;
      float weight = exp(-dot(far, far) * 0.5);
      votes[footing(next)] += weight;
      total += weight;
    }
  }
  if (total <= 0.0) return uInk[footing(here)];
  vec3 sum = vec3(0.0);
  float rest = 0.0;
  float rough = 0.0;
  for (int index = 1; index < 14; index++) {
    if (index == ROAD) continue;
    float weight = pow(votes[index] / total, 2.5);
    sum += uInk[index] * weight;
    rough += grainOf(index) * weight;
    rest += weight;
  }
  float road = rest > 0.0 ? smoothstep(0.44, 0.56, votes[ROAD] / total) : 1.0;
  vec3 ground = rest > 0.0 ? sum / rest : uInk[ROAD];
  if (uHasRamp) ground = mix(rampAt(here.height), ground, 0.12);
  ground = mix(ground, uHasRamp ? mix(rampAt(here.height), uInk[ROAD], 0.8) : uInk[ROAD], road);
  return ground * (1.0 + grainAt(at) * mix(rest > 0.0 ? rough / rest : 0.0, grainOf(ROAD), road));
}

/** A line every five metres of height, stronger every twenty five, as wide on a hill as on a plain */
float contourAt(float height, vec2 slope) {
  float steep = length(slope);
  if (steep < 0.015) return 0.0;
  float level = height / 5.0;
  float nearest = floor(level + 0.5);
  float far = abs(level - nearest) * 5.0 / steep;
  float wide = max(0.3, uPixel.x / uFactor * 0.7);
  return (1.0 - smoothstep(wide * 0.5, wide * 1.5, far)) * (mod(nearest, 5.0) == 0.0 ? 0.5 : 0.24);
}

vec4 paintOpen(vec2 at) {
  Spot here = find(at);
  int foot = footing(here);
  vec3 ink = uUnseen;
  float height = here.height;
  if (foot != 0) {
    vec2 slope = slopeAt(at, here);
    if (isTerrain(here)) {
      ink = terrainAt(at, here) * lightOf(slope);
      if (uContours) ink = mix(ink, uContour, contourAt(height, slope));
    } else {
      ink = uInk[foot];
      float above = height - groundAt(at);
      // A road on a bridge is still a road, and a rock is never a roof
      if (foot == ROCK) ink *= 0.92 + clamp(above, 0.0, 12.0) * 0.02;
      else if (foot != ROAD && above > 2.2) ink = mix(ink, uRoof, uRoofing) * (0.9 + clamp(above, 0.0, 40.0) * 0.005);
      else if (foot != ROAD && above > 0.45) ink = mix(ink, uThing, 0.45);
      ink *= lightOf(slope) * (1.0 + grainAt(at) * grainOf(foot));
      if (uEdges && isEdge(at, here, foot == ROCK ? 1.0 : 0.5)) ink = mix(ink, uLine, foot == ROCK ? 0.3 : 0.75);
    }
  }

  vec2 leaves, water;
  coverAt(at, foot == 0 ? -9999.0 : height, leaves, water);
  if (water.x > 0.0) {
    float depth = foot == 0 ? 8.0 : water.y - height;
    float deep = uWaterDepth ? 1.0 - exp(-max(depth, 0.0) / 2.5) : 0.6;
    vec3 wet = uInk[WATER] * mix(1.35, 0.8, deep);
    ink = mix(ink, wet, smoothstep(0.4, 0.6, water.x) * (uWaterDepth ? mix(0.6, 0.95, deep) : 0.85));
    if (water.x > 0.5) height = max(height, water.y);
  }
  float leafy = uTrees && uCrowns ? smoothstep(0.42, 0.58, leaves.x) : 0.0;
  if (leafy > 0.0) {
    // The side of a tree top towards the sun is lighter
    vec2 toSun, wet;
    coverAt(at + uSun * 1.2, foot == 0 ? -9999.0 : here.height, toSun, wet);
    float round = toSun.x < 0.3 ? 0.25 : clamp((leaves.y - toSun.y) * 0.18, -0.28, 0.3);
    ink = mix(ink, uLeaves * (1.0 + round * max(uRelief, 0.4) + grainAt(at * 1.6) * 0.3), leafy * 0.9);
    if (leafy > 0.5) height = max(height, leaves.y);
  }
  if (foot != 0 || water.x > 0.5) ink *= mix(vec3(1.0), vec3(0.1, 0.13, 0.2), shadowAt(at, height) * uShadow);
  return vec4(ink, 1.0);
}

/** Next to a wall it is a little darker, so rooms are easier to tell */
float cornerAt(vec2 at) {
  float walls = 0.0;
  // Going outwards in a spiral no two places are as far, and the shade fades without steps
  for (int index = 0; index < 32; index++) {
    float far = (float(index) + 0.5) / 32.0;
    float turn = float(index) * 2.3999632;
    if (isWall(look(at + vec2(cos(turn), sin(turn)) * far * 0.9))) walls += 1.0 - far;
  }
  return min(walls / 7.0, 1.0);
}

vec4 paintInside(vec2 at) {
  Spot here = find(at);
  int foot = footing(here);
  if (isWall(here)) return vec4(uWall, 1.0);
  if (foot == 0) return vec4(0.0);
  if (isBelow(here)) return vec4(uInk[foot], 0.2);
  float above = here.height - baseAt(here, at);
  vec3 ink = uInk[foot] * 0.8;
  if (!isTerrain(here)) {
    if (above > 1.9) ink = mix(ink, uThing, 0.8);
    else if (above > 0.35) ink = mix(ink, uThing, 0.5);
  }
  ink *= lightOf(slopeAt(at, here)) * (1.0 + grainAt(at) * grainOf(foot));
  if (uEdges && isEdge(at, here, 0.3)) ink = mix(ink, uLine, 0.7);
  ink *= 1.0 - cornerAt(at) * uShadow * 0.8;
  return vec4(ink, 1.0);
}

void main() {
  vec2 at = (gl_FragCoord.xy / uPicture * uCrop.zw + uCrop.xy) * uPixel;
  vec4 found = uKind == 0 ? paintOpen(at) : paintInside(at);
  vec3 ink = found.rgb * uBrightness;
  ink = clamp(mix(vec3(dot(ink, vec3(0.299, 0.587, 0.114))), ink, uSaturation), 0.0, 1.0);
  color = vec4(ink * found.a, found.a);
}`;

/**
 *  The map standing up: a net of points over a tile, each as high as what is there. No list of points is needed, they are read
 *  from what was measured. The points around the net hang down, so no gaps show next to a coarser tile. Pass 0 is the ground
 *  with all that is solid, 1 the upper half of the tree tops and 2 the lower.
 */
export const reliefPlaceCode = `#version 300 es
${reading}
uniform int uSteps, uPass;
uniform vec4 uTile;
uniform vec2 uArea;
uniform float uHang, uSlab, uBase, uTall, uWallTop;
uniform mat4 uEye;
out vec3 place;
out vec3 facing;
out float leafy;

uvec4 crownAt(vec2 at) {
  if (!uHasCover) return uvec4(0u);
  return texelFetch(uCover, clamp((ivec2(floor(at / uPixel)) - uOrigin) / 2, ivec2(0), (uSize + 1) / 2 - 1), 0);
}

/** The top of the leaves, which goes down to their edge where they end. Also tells how much of them is here. */
vec2 domeAt(vec2 at, float usual) {
  uvec4 crown = crownAt(at);
  float edge = crown.a != 0u ? float(crown.a) * uUnit + uLow : usual;
  vec2 leaves, water;
  coverAt(at, -9999.0, leaves, water);
  return vec2(leaves.x > 0.0 ? mix(min(edge, leaves.y), leaves.y, smoothstep(0.45, 1.0, leaves.x)) : edge, leaves.x);
}
void main() {
  int across = uSteps + 3;
  ivec2 index = ivec2(gl_VertexID % across, gl_VertexID / across) - 1;
  ivec2 inner = clamp(index, ivec2(0), ivec2(uSteps));
  vec2 at = uTile.xy + vec2(inner) / float(uSteps) * uTile.zw;
  // On the very line between two pixels it would be now one and now the other
  vec2 from = clamp(at + 0.5 * uPixel, uPixel * 0.5, uArea - uPixel * 0.5);
  Spot here = find(from);
  int foot = footing(here);
  float height = here.height;
  facing = vec3(0.0, 1.0, 0.0);
  leafy = 0.0;

  if (uPass == 0) {
    if (uKind == 0) {
      if (foot == 0) height = groundAt(at);
      uvec4 crown = crownAt(from);
      if (int(crown.g) == WATER) height = max(height, float(crown.r) * uUnit + uLow);
    } else {
      float base = baseAt(here, at);
      if (foot == 0 || isBelow(here)) height = base;
      if (hasWall(from, uTile.z / float(uSteps))) height = base + uWallTop;
    }
    if (index != inner) {
      bool isBorder = any(lessThan(at, vec2(0.01))) || any(greaterThan(at, uArea - 0.01));
      height = isBorder && uKind == 0 ? uSlab : height - uHang;
    }
  } else {
    uvec4 crown = crownAt(from);
    float ground = foot == 0 ? groundAt(at) : height;
    if (crown.b != 0u || crown.a != 0u) {
      vec2 dome = domeAt(from, ground);
      leafy = index == inner ? dome.y : 0.0;
      float top = dome.x;
      vec2 reach = max(uPixel * 1.5, vec2(0.5));
      vec4 around = vec4(domeAt(from - vec2(reach.x, 0.0), top).x, domeAt(from + vec2(reach.x, 0.0), top).x, domeAt(from - vec2(0.0, reach.y), top).x, domeAt(from + vec2(0.0, reach.y), top).x);
      facing = normalize(vec3(around.x - around.y, 2.0 * reach.x, around.z - around.w));
      float rim = crown.b != 0u ? min(float(crown.b) * uUnit + uLow, top) : top;
      if (uPass == 2) {
        top = max(rim - (top - rim) * 0.8, min(ground + 0.8, top));
        facing.y = -facing.y;
      }
      height = top;
    }  }
  place = vec3(at.x, height, at.y);
  gl_Position = uEye * vec4(at.x, uBase + (height - uBase) * uTall, at.y, 1.0);
}`;

/** The picture of the ground laid over it. What stands upright takes the colour of the edge above it, and its own light. */
export const reliefPaintCode = `#version 300 es
${reading}
uniform sampler2D uPicture;
uniform vec4 uCrop;
uniform int uPass;
uniform vec3 uWall, uLeaves;
uniform vec2 uSun;
uniform float uSunSlope, uShadow, uBrightness, uSaturation, uTall, uDim, uStep;
uniform bool uGrain;
/** Where the inside of a building is shown, and the level around it is not */
uniform vec4 uHoles[16];
uniform int uHoleCount;
in vec3 place;
in vec3 facing;
in float leafy;
out vec4 color;

vec3 finish(vec3 ink) {
  ink *= uBrightness;
  return clamp(mix(vec3(dot(ink, vec3(0.299, 0.587, 0.114))), ink, uSaturation), 0.0, 1.0);
}

void main() {
  for (int index = 0; index < uHoleCount; index++) if (all(greaterThan(place.xz, uHoles[index].xy)) && all(lessThan(place.xz, uHoles[index].zw))) discard;
  vec3 sun = normalize(vec3(uSun.x, uSunSlope, uSun.y));
  if (uPass > 0) {
    if (leafy < 0.5) discard;
    vec3 way = normalize(facing);
    float light = 0.72 + 0.5 * dot(way, sun) * max(uShadow, 0.35) * 1.6;
    float grain = uGrain ? spots(place.xz * 1.4 + place.y) * 0.24 + spots(place.xz * 4.0 - place.y * 2.0) * 0.18 - 0.21 : 0.0;
    color = vec4(finish(uLeaves * clamp(light + grain, 0.35, 1.5) * 1.1) * uDim, 1.0);
    return;
  }
  vec3 real = vec3(place.x, place.y * uTall, place.z);
  vec3 way = normalize(cross(dFdx(real), dFdy(real)));
  if (way.y < 0.0) way = -way;
  vec2 uv = (place.xz / uPixel - uCrop.xy) / uCrop.zw;
  vec4 ink = texture(uPicture, uv);
  float steep = 1.0 - smoothstep(0.22, 0.5, way.y);
  if (steep > 0.0) {
    // Each step of a wall looks its own way: what is higher all around tells where the whole wall looks
    vec2 rise = vec2(0.0);
    for (int index = 0; index < 12; index++) {
      float turn = float(index) * 0.5235988;
      vec2 side = vec2(cos(turn), sin(turn));
      Spot next = look(place.xz + side * max(0.7, uPixel.x * 2.2));
      if ((next.what & 31) != 0) rise += side * clamp(next.height - place.y, -4.0, 4.0);
    }
    vec2 inward = length(rise) > 0.5 ? normalize(rise) : -way.xz / max(length(way.xz), 0.001);
    way = normalize(vec3(-inward.x, way.y, -inward.y));
    vec4 above = textureLod(uPicture, ((place.xz + inward * max(0.6, uPixel.x * 1.6)) / uPixel - uCrop.xy) / uCrop.zw, 2.0);
    if (above.a < 0.5) above = ink;
    vec3 side = above.rgb / max(above.a, 0.01);
    side = mix(side, finish(uWall) * 0.75, uKind == 0 ? 0.25 : 0.6);
    float up = place.y - baseAt(look(place.xz), place.xz);
    side *= (0.62 + 0.42 * max(dot(way, sun), 0.0)) * mix(0.62, 1.0, clamp(up / 4.0 + 0.25, 0.0, 1.0));
    ink = mix(ink, vec4(side, 1.0) * max(ink.a, above.a), steep);
  }
  if (uKind != 0) {
    float up = place.y - baseAt(look(place.xz), place.xz);
    if (up > 0.25 && hasWall(place.xz, uStep * 1.5)) ink = vec4(finish(uWall) * (steep < 0.5 ? 1.0 : mix(0.4, 0.75, clamp(up / 2.3, 0.0, 1.0)) * (0.8 + 0.3 * max(dot(way, sun), 0.0))), 1.0);
  }
  if (ink.a < 0.5) discard;
  color = vec4(ink.rgb / ink.a * uDim, 1.0);
}`;

/** Poles, beams, fences and railings: a box for each, without the side nobody sees */
export const boxPlaceCode = `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec4 area;
layout(location = 1) in vec3 ends;
uniform mat4 uEye;
uniform float uBase, uTall, uLeast;
uniform vec4 uHoles[16];
uniform int uHoleCount;
out vec3 facing;
out float up;
flat out int kind;
const vec3 ways[5] = vec3[](vec3(0, 1, 0), vec3(1, 0, 0), vec3(-1, 0, 0), vec3(0, 0, 1), vec3(0, 0, -1));
void main() {
  int side = gl_VertexID / 6;
  int corner = gl_VertexID % 6;
  vec2 part = vec2(corner == 1 || corner == 2 || corner == 4, corner == 2 || corner == 4 || corner == 5) * 2.0 - 1.0;
  facing = ways[side];
  vec3 at = facing;
  if (side == 0) at.xz = part;
  else if (side < 3) at.yz = part;
  else at.xy = part;
  vec2 size = max(area.zw, vec2(uLeast));
  vec2 middle = area.xy + area.zw * 0.5;
  float height = at.y > 0.0 ? ends.x : ends.y;
  up = height - ends.y;
  kind = int(ends.z);
  gl_Position = uEye * vec4(middle.x + at.x * size.x * 0.5, uBase + (height - uBase) * uTall, middle.y + at.z * size.y * 0.5, 1.0);
  // Behind the eye nothing is drawn
  for (int index = 0; index < uHoleCount; index++) if (all(greaterThan(middle, uHoles[index].xy)) && all(lessThan(middle, uHoles[index].zw))) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
}`;

export const boxPaintCode = `#version 300 es
precision highp float;
precision highp int;
uniform vec3 uInk[14];
uniform vec3 uThing;
uniform vec2 uSun;
uniform float uSunSlope, uRoofing, uBrightness, uSaturation, uDim;
in vec3 facing;
in float up;
flat in int kind;
out vec4 color;
void main() {
  vec3 ink = mix(uInk[min(kind, 13)], uThing, uRoofing);
  float light = facing.y > 0.5 ? 1.0 : (0.68 + 0.1 * max(dot(facing, normalize(vec3(uSun.x, uSunSlope, uSun.y))), 0.0)) * mix(0.7, 1.0, clamp(up / 2.5, 0.0, 1.0));
  ink *= light * uBrightness;
  color = vec4(clamp(mix(vec3(dot(ink, vec3(0.299, 0.587, 0.114))), ink, uSaturation), 0.0, 1.0) * uDim, 1.0);
}`;

/** Puts a picture in its place on the screen */
export const showQuadCode = `#version 300 es
uniform vec4 uPlace, uPart;
out vec2 at;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  at = uPart.xy + corner * uPart.zw;
  gl_Position = vec4(uPlace.xy + corner * uPlace.zw, 0.0, 1.0);
}`;

/** Seen from near, a curve goes through the pixels (Catmull-Rom), so lines stay sharp and no squares show */
export const showCode = `#version 300 es
precision highp float;
uniform sampler2D uPicture;
uniform vec2 uTexels;
uniform bool uIsLarge;
uniform float uAlpha;
in vec2 at;
out vec4 color;

vec4 curve(vec2 place) {
  vec2 pixel = place * uTexels;
  vec2 middle = floor(pixel - 0.5) + 0.5;
  vec2 f = pixel - middle;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 p0 = (middle - 1.0) / uTexels;
  vec2 p3 = (middle + 2.0) / uTexels;
  vec2 p12 = (middle + w2 / w12) / uTexels;
  vec4 sum = texture(uPicture, vec2(p12.x, p0.y)) * w12.x * w0.y
    + texture(uPicture, vec2(p0.x, p12.y)) * w0.x * w12.y
    + texture(uPicture, p12) * w12.x * w12.y
    + texture(uPicture, vec2(p3.x, p12.y)) * w3.x * w12.y
    + texture(uPicture, vec2(p12.x, p3.y)) * w12.x * w3.y;
  float weight = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return clamp(sum / weight, 0.0, 1.0);
}

void main() {
  vec4 found = uIsLarge ? curve(at) : texture(uPicture, at);
  color = vec4(min(found.rgb, vec3(found.a)), found.a) * uAlpha;
}`;
