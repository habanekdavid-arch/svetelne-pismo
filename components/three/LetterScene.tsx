"use client";

import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Center, Environment, OrbitControls, useTexture } from "@react-three/drei";
import { EffectComposer, Bloom } from "@react-three/postprocessing";
import { MATERIALS, OPAL_WHITE, fontOptions, finishForColor, faceKindFor, type FaceKind } from "@/lib/options";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import {
  useTTFFont,
  buildSolidGeometry,
  buildHaloGlowTexture,
  capHeightLocal,
  textShapeLines,
  logoShapeLines,
  GLYPH_SIZE,
  type ShapeLines,
  MATERIAL_GROUP,
} from "@/components/three/letterGeometry";
import type { SignType, LightModeId, MaterialOption } from "@/lib/types";
import type { BladeSides, LogoBox, LogoContour, LogoOutline } from "@/lib/logo";
import { DEFAULT_WALL, wallSurface, wallTint as tintOf, type Wall } from "@/lib/walls";
import { useWallTexture, usePhotoTexture } from "@/components/three/wallTexture";
import { mmToUnits } from "@/components/three/scale";
import { useT } from "@/lib/i18n/client";

// ─────────────────────────────────────────────────────────────────────────────
// TUNABLE CONSTANTS
// ─────────────────────────────────────────────────────────────────────────────

const ENV_HDR_PATH        = "/hdri/studio.hdr";
// Ambient, not glow. Lifted so the BODY COLOUR of the letter reads in every
// mode: the customer picks a colour from a swatch and has to see that colour
// on the sign, whether it is lit from the front or from behind. It
// does not touch how bright the LEDs are — that is the emissive below.
// It lights face, return and wall alike and casts no shadow, so by day it is
// kept to what the reflections need (it was 0.92) and the key light below
// does the shaping — at 0.92 the letters looked printed on the wall.
const ENV_INTENSITY            = 0.6;   // day — neutral studio HDRI
const ENV_INTENSITY_DEEP_NIGHT = 0.06;  // night at 100 % — the sign is the light

// Scene lights by day and at the darkest night; the night slider (0–100 %)
// mixes between the two (geometrically — see `mix` in SceneContent), so the
// default night is clearly darker than the old fixed one (ambient 0,62 / key
// 0,55) and 100 % is a dark street where the sign is the light.
//
// The ambient share is kept low on purpose. It lights every surface the same,
// face and return alike, and with it at 0.82 a black letter's face and sides
// came out the same black and a white letter's the same white — the depth of
// the build disappeared and the letters looked printed on the wall. The key
// light does the work instead, so the face, the top edge and the shaded side
// of each letter come out as three different tones, the way they do in a
// photograph.
const LIGHT_DAY        = { ambient: 0.3,  key: 2.6,  fill: 0.65 } as const;
const LIGHT_DEEP_NIGHT = { ambient: 0.07, key: 0.28, fill: 0.03 } as const;
/** How dark the wall's night tint goes at 100 %. */
const WALL_DEEP_NIGHT_SCALE = 0.5;
/** The customer's photo at 100 % night. */
const PHOTO_DEEP_NIGHT_TINT = "#55555c";
/** Where the night slider starts. */
export const DEFAULT_NIGHT_LEVEL = 0.7;
/** How dark "0 %" night already is — dusk. */
const NIGHT_FLOOR = 0.2;
const TONEMAP_EXPOSURE    = 0.95;

// PBR texture tiling (tiles per letter face) for the 3D-print layer lines —
// the only build that carries a surface texture.
const THREED_REPEAT   = 8;   // ribbed_corduroy — 8× simulates fine FDM layer lines

// Bloom — the ONLY light source is material emissive; no scene point-lights
// drive it. Threshold tuned so only emissive faces bloom.
const BLOOM_LUMINANCE_THRESHOLD = 0.85;
const BLOOM_LUMINANCE_SMOOTHING = 0.4;
// Bloom is drawn in screen space, so whatever it spreads lands on the wall
// round the letter. A front-lit letter shines forward, out of its face, and
// throws no light onto the wall behind it — its flare is kept tight to the
// face (small radius) so it reads as a bright face, not as a glow on the
// wall. Only a halo letter lights the wall, and there the spread is the point.
// Tight: the dark return right beside a lit face is what shows a front-lit
// letter's depth at night, and a wide flare painted straight over it (0.82)
// left only a glowing cut-out.
const BLOOM_RADIUS_FRONT        = 0.4;
const BLOOM_RADIUS_HALO         = 0.85;
// Softened across the board — bloom is what turns a bright face into a white
// blob, so each mode gets only as much flare as it needs to read as light.
const BLOOM_INTENSITY_BASE      = 0.3;  // front — a lit face flares round its edges, but not over the dark return beside it
const BLOOM_INTENSITY_HALO      = 0.55; // back — on top of the glow texture, enough to make the halo read as light
// A saturated colour gets a little more flare on top of the brightness
// correction in LetterScene (shineLum), so it reads as coloured light.
const BLOOM_INTENSITY_SAT_GAIN  = 0.55;

// Depth is at true scale too (mmToUnits), so a 60 mm profile on a 300 mm
// letter reads as exactly that. This floor only keeps a degenerate extrusion
// from being built.
const MIN_DEPTH_UNITS     = 0.012; // crash-safety floor only, not a visual design choice

const TEXT_DEBOUNCE_MS = 300; // only text/thickness are debounced — font switches are discrete clicks, not rapid-fire

// Default 3/4 view. The sign doesn't auto-rotate, but the viewer can drag
// within a limited arc (see OrbitControls in SceneContent) to look around it.
// About 33° from the right and 13° from above: far enough round that the
// sides of the letters and their top edges are in the picture, so a 30 mm
// profile and a 120 mm one look like what they are. Nearly head-on (the old
// ~13°) the returns were a hairline and every build looked flat.
const CAMERA_POS: [number, number, number]    = [4.3, 1.87, 6.62];
const CAMERA_TARGET: [number, number, number] = [0, 0.05, 0];
const CAMERA_FOV = 30;
// ± horizontal drag range: far enough round to see the sign almost edge-on —
// its returns, the edge of the plexi, the side of a box — in their own colour.
// Not 90°: the picture is ~22° wide either side of its centre, and past about
// 66° its edge would look along the wall, past its end.
const ORBIT_AZIMUTH = 1.4; // the view cone (ViewCone) is the real limit
// Up and down: from well above (the top edges) to below (the undersides).
const ORBIT_UP   = 1.05;
const ORBIT_DOWN = 0.85;
// The letters sit flat against the wall — no forward pitch, which used to
// lift their top edge off the surface.
const VIEW_TILT = 0;
// How far the camera sits from what it is looking at. Taken from the two
// constants above rather than read off the live camera, so the framing the
// photo backdrop is sized for does not change as the viewer drags the sign.
const NOMINAL_VIEW_DISTANCE = Math.hypot(
  CAMERA_POS[0] - CAMERA_TARGET[0],
  CAMERA_POS[1] - CAMERA_TARGET[1],
  CAMERA_POS[2] - CAMERA_TARGET[2],
);

// The wall the letters are mounted on. It used to be a flat 110 × 60 plane
// with a painted gradient; it is a real surface now — plaster, render,
// concrete or brick — tiled at true scale (components/three/wallTexture.ts),
// or the customer's own photo of the wall the sign is going on.
//
// Big enough that the camera never sees past it, even standing back for a
// two-metre nápis at the end of its orbit. The texture tiles at true scale, so
// the size of the plane costs nothing in sharpness.
const WALL_WIDTH  = 3000;
const WALL_HEIGHT = 1800;
// The camera's far plane: at the end of the orbit it looks a long way along the wall.
const CAMERA_FAR = 4000;

// A photo backdrop hangs just in front of the wall. It is sized to what the
// camera can actually SEE at the wall, not to the whole backdrop plane — the
// wall is 46 units wide while the shot is about 9, so covering the plane
// blew every photo up some five times and showed one blurry patch of it.
// The factor leaves room to drag the view around without running off the
// photo's edge.
// ── Framing ───────────────────────────────────────────────────────────────────
// The sign is always at true size (components/three/scale.ts), so what changes
// with its size is where the camera stands. On a painted wall it stands back
// just far enough to see the whole nápis, and the share of the picture the
// sign takes grows gently with its height — so a bigger sign still LOOKS
// bigger while the bricks shrink behind it, and a small one is not a speck.
const FRAME_FILL_AT_300MM = 0.30;   // share of the frame height a 300 mm sign takes
const FRAME_FILL_CURVE    = 0.35;   // how that share grows with height (0 = never)
const FRAME_FILL_MIN      = 0.16;
const FRAME_FILL_MAX      = 0.62;
const FRAME_WIDTH_FILL    = 0.76;   // leaves room for the near end, which perspective enlarges
const FRAME_MIN_DISTANCE  = 0.9;
const FRAME_EASE          = 0.14;   // per frame — size changes glide instead of jump

// How far off the wall the letters stand. Back-lit letters sit on spacers so
// the light has room to spread behind them; everything else is close-mounted.
// Front-lit and unlit letters are fixed flush to the wall; the half a
// millimetre only keeps the two surfaces from flickering into each other.
const WALL_GAP_MM      = 0.5;
const WALL_GAP_HALO_MM = 30;

const PHOTO_WALL_OFFSET = 0.0015;
const PHOTO_COVER = 2.2;

// Emissive scale per light mode, per face group (front cap / side wall / back
// cap). The two modes are the ones the price list sells: svetelné spredu and
// svetelné zozadu.
//
// All three were toned down: a lit sign at night is bright, but on a screen a
// face driven to the top of the range clips to a flat slab of colour with the
// letterform boiled out of it. Keeping the face under that ceiling is what
// leaves the shape — and the seam between face and return — readable.
const FACE_EMISSIVE: Record<LightModeId, { front: number; side: number; back: number }> = {
  // Front-lit: the face carries the light and nothing else does. The returns
  // are opaque painted metal or plastic, and the back is against the wall —
  // any light there would read as a glow thrown onto the wall, which a
  // front-lit letter does not have. The face is a touch brighter than it was,
  // to make up for the aura it no longer gets round it (HaloGlow below).
  front: { front: 0.85, side: 0.0, back: 0.0 },
  // Back-lit: nothing the camera can see emits. The face and the returns stay
  // the material's own colour — a back-lit letter reads as a dark silhouette —
  // and the light lives entirely on the wall behind it (see HaloGlow below).
  back:  { front: 0.00, side: 0.04, back: 0.58 },
};
// Eased off twice now (3.2 / 1.55 → 2.3 / 1.3 → here): past a point the glow
// stops being light ON a letter and becomes a white shape instead, and on a
// screen that point comes far sooner than on a real façade.
const EMISSIVE_BASE_INTENSITY   = 1.75;
const EMISSIVE_NIGHT_MULTIPLIER = 1.15;
// How much of that is taken away from a fully saturated LED colour, so it
// survives tone mapping as a colour instead of clipping to white. 0 = the old
// behaviour (everything white), 1 = a saturated LED would not glow at all.
const SATURATED_EMISSIVE_CUT    = 0.42;

// ── Halo wall glow ──────────────────────────────────────────────────────────
// The wall glow is a texture built from the glyph outlines themselves
// (letterGeometry.ts buildHaloGlowTexture), laid flat on the wall with
// additive blending. That is what makes the light follow the letterform —
// tight at the contour, fading out over half a letter height, and glowing
// inside counters like the bowl of an "A".
//
// It replaced three point lights parked behind the sign: point lights throw
// round pools, so a wide nápis was lit by a row of blobs that had nothing to
// do with its letters.
//
// The gain is a multiplier on the LED colour. Above 1 the core of the glow
// passes the bloom threshold, so the halo blooms the way a real one flares on
// camera. The framebuffer is HalfFloat (see the Canvas below), so values over
// 1 survive to the bloom pass instead of being clipped.
// Brightness of the halo at the letter's edge. Was 1.65, which with the old
// letter-sized reach turned the wall into one white slab and fogged the face
// of the letter itself; a real halo is bright at the edge and gone soon after.
const HALO_GLOW_GAIN        = 1.3;
// How far the light spreads past the letter's edge, in real millimetres:
// back-lit letters stand ~30 mm off the wall, and the pool they throw fades
// out within about three times that.
const HALO_REACH_MM         = 95;
// A front-lit letter used to get the same glow, weaker, as an aura round it.
// It is gone: light that leaves through the face goes forward, and a soft
// patch of light on the wall behind the letter is exactly what a front-lit
// sign does NOT have — it read as the letter casting a shadow of light.
// How far the glow's own colour is pulled toward white before the gain is
// applied. Without it a saturated LED colour can never clip to white, and the
// halo stays flatly amber across its whole spread. With it the core clips —
// bright warm white right at the contour, easing back into the LED's own
// colour as it fades — which is what a back-lit sign looks like in a photo.
const HALO_GLOW_WHITE_MIX   = 0.34;
const HALO_GLOW_WALL_OFFSET = 0.004; // in front of the wall, to avoid z-fighting

// How far a transmissive material's (plexi) body colour is pulled toward
// white when illuminated (0 = full bodyColor, 1 = fully white).
//
// It used to be 0.45, which was the single biggest reason a colour looked
// different depending on the light mode: picking red on 30 mm plexi gave a
// washed pink while the same red on an unlit sign was red. Kept small — lit
// acrylic really does lighten — but not nearly enough to lose which colour
// was chosen.
const WHITE_BASE_BLEND = 0.12;

// Below this peak channel (linear) a coloured sheet starts to hold light back —
// how black and dark grey acrylic stay dark when lit from behind.
const DARK_SHEET_PASS = 0.1;

/** Milky (opal) white acrylic — the edges of a 30 mm plexi letter. */
const OPAL_ACRYLIC = OPAL_WHITE.value;
/** How bright a lit 30 mm plexi letter's white edges glow. */
const PLEXI_EDGE_EMISSIVE = 0.5;

// ─────────────────────────────────────────────────────────────────────────────

type LightSettings = {
  emissiveFront: number;
  emissiveSide:  number;
  emissiveBack:  number;
};

/**
 * How hard a colour can be driven before it stops being that colour.
 *
 * ACES tone mapping rolls bright values off toward white, and a saturated LED
 * is dark to begin with — so it has to be driven hard to look lit, and by the
 * time it looks lit it has rolled off to white. Measured: red, green and blue
 * all came out of the renderer as #ffffff, indistinguishable from each other
 * and from the whites.
 *
 * So a saturated colour gets less emissive, not more. It still reads as light
 * (it is well above the bloom threshold) but it stays red, green or blue. A
 * white LED is unaffected, which is what keeps the warm white looking the way
 * it did.
 */
function saturationHeadroom(color: THREE.Color): number {
  // Chroma (brightest channel minus darkest), not HSL saturation: HSL calls
  // warm white — #ffcf9a — fully saturated, which dimmed a warm-white face
  // as much as a red one and left it looking like beige paint instead of
  // light. Chroma rates it for what it is, a pale tint.
  const chroma = Math.max(color.r, color.g, color.b) - Math.min(color.r, color.g, color.b);
  return 1 - SATURATED_EMISSIVE_CUT * Math.min(1, chroma);
}

function getLightingSettings(
  signType: SignType,
  lightMode: LightModeId,
  night: boolean,
  glowColor: THREE.Color,
): LightSettings {
  // A plain sign never emits — and neither does an illuminated one in daylight.
  // A real sign is switched off during the day, so Deň shows the physical
  // object: the material, the body colour, the depth and the shadow it casts.
  // Noc is where the LEDs come on. This also means Deň and Noc now differ in
  // the one way a customer cares about, instead of both looking lit.
  if (signType === "plain" || !night) {
    return { emissiveFront: 0, emissiveSide: 0, emissiveBack: 0 };
  }
  const base = FACE_EMISSIVE[lightMode];
  const n    = EMISSIVE_NIGHT_MULTIPLIER * EMISSIVE_BASE_INTENSITY * saturationHeadroom(glowColor);
  return {
    emissiveFront: base.front * n,
    emissiveSide:  base.side  * n,
    emissiveBack:  base.back  * n,
  };
}

function safeColor(v: string): string {
  return !v || v.includes("gradient") ? "#00c8ff" : v;
}

function safeColorHex(color: THREE.Color): string {
  return `#${color.getHexString()}`;
}

// Turn a chosen finish into the PBR surface it physically is: a matt lacquer
// loses its sheen, a metallic one (silver, gold) reflects in its own colour.
function applyFinish(
  params: THREE.MeshPhysicalMaterialParameters,
  hex: string,
  roughness: number,
): void {
  const finish = finishForColor(hex);
  if (finish === "metallic") {
    params.metalness = 1;
    params.roughness = 0.26;
    params.clearcoat = 0.4;
    params.clearcoatRoughness = 0.1;
    params.envMapIntensity = Math.max(params.envMapIntensity ?? 1, 1.6);
    return;
  }
  if (finish === "matte") {
    params.roughness = Math.min(1, roughness * 1.9 + 0.2);
    params.clearcoat = 0;
  }
}

// Data-driven PBR material builder — all tweakable values live in MaterialOption.pbr.
// Used for all three face groups: front/back caps use isSide=false (same
// physical face material, just different emissive), the cut side wall uses
// isSide=true (matOpt's side roughness/transmission multipliers).
function buildPhysicalMat(
  matOpt: MaterialOption,
  color: THREE.Color,
  emissive: THREE.Color,
  emissiveIntensity: number,
  isSide: boolean,
  isIlluminated: boolean,
): THREE.MeshPhysicalMaterial {
  const p = matOpt.pbr;

  const roughness    = isSide
    ? (p.sideRoughness ?? p.roughness * (p.sideRoughnessMul ?? 1))
    : p.roughness;
  const emissiveScale = isSide ? (p.emissiveSideScale ?? 1) : (p.emissiveFrontScale ?? 1);
  const scaledEmissive = emissiveIntensity * emissiveScale;

  // useWhiteBase: transmissive materials (plexi) read as clear glass when lit,
  // so the body colour is only partially blended toward white (not fully
  // overridden) — a dark bodyColor still stays legible as a tinted acrylic
  // instead of washing out to a pale, hard-to-see near-white on load.
  // In plain mode the chosen colour is shown at full strength.
  const baseColor = (p.useWhiteBase && isIlluminated)
    ? color.clone().lerp(new THREE.Color(0xffffff), WHITE_BASE_BLEND)
    : color;

  const params: THREE.MeshPhysicalMaterialParameters = {
    color:              baseColor,
    emissive,
    emissiveIntensity:  scaledEmissive,
    roughness,
    metalness:          p.metalness ?? 0,
    anisotropy:         isSide ? 0 : (p.anisotropy ?? 0),
    clearcoat:          isSide ? 0 : (p.clearcoat ?? 0),
    clearcoatRoughness: p.clearcoatRoughness ?? 0,
    envMapIntensity:    p.envIntensity ?? 1,
  };

  if (p.transmission !== undefined) {
    params.transmission = p.transmission * (isSide ? (p.sideTransmissionMul ?? 1) : 1);
    params.ior          = p.ior ?? 1.5;
    params.thickness    = p.thickness ?? 0.3;
    params.transparent  = true;
    // A fully transmissive surface takes almost nothing from `color` — light
    // goes straight through it — which is why a coloured plexi letter used to
    // read as clear glass whatever swatch was picked. Tinted acrylic is
    // coloured by what the light loses on its way THROUGH the sheet, so the
    // chosen colour belongs here, as the attenuation.
    params.attenuationColor    = baseColor;
    params.attenuationDistance = p.attenuationDistance ?? 0.22;
  } else {
    // A matt lacquer is the same paint with the sheen taken out of it. Skipped
    // for transmissive materials (plexi), whose surface is the acrylic itself,
    // not a coating.
    applyFinish(params, safeColorHex(color), roughness);
  }

  return new THREE.MeshPhysicalMaterial(params);
}

// ── The face ────────────────────────────────────────────────────────────────
//
// What the front of the letter is made of changes how it looks far more than
// its colour does (lib/options.ts faceKindFor):
//
//   · a translucent ACRYLIC face — the front of a lit channel letter or of a
//     3D-printed letter with a plexi front — is smooth and glossy, never takes
//     the brushed-metal or print texture of its return, and when it is lit from
//     behind it glows in the colour the light has AFTER passing through it:
//     white LEDs behind a red face make a red letter, exactly as in a shop
//     window. That is the whole reason a lit sign is ordered with a face colour;
//   · a UV-PRINTED face is a satin print on acrylic;
//   · otherwise the face is the same stuff as the return, just its own colour.

// Clear cast acrylic: a mirror-smooth sheet with a lacquer-like top coat.
const ACRYLIC_FACE = { roughness: 0.0, clearcoat: 1, clearcoatRoughness: 0.0, envMapIntensity: 2.2, specularIntensity: 1 } as const;
// UV print: the ink lies ON the sheet, so it is satin rather than glass.
const PRINT_FACE   = { roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.8 } as const;

/**
 * The colour a front-lit acrylic face actually emits: the LED's light with the
 * face's own colour filtering it. The face colour is normalised to its
 * brightest channel first, so a colour tints the light rather than dimming it
 * — a red face lets the red through at full strength.
 */
function filteredThroughFace(led: THREE.Color, face: THREE.Color): THREE.Color {
  const peak = Math.max(face.r, face.g, face.b, 1e-3);
  // A dark sheet lets next to nothing through: black acrylic stays dark
  // instead of glowing grey-white once its colour is normalised.
  const pass = Math.min(1, peak / DARK_SHEET_PASS);
  return led.clone().multiply(
    new THREE.Color((face.r / peak) * pass, (face.g / peak) * pass, (face.b / peak) * pass),
  );
}

/** What the lit part of the sign really shines in — for bloom and headroom. */
function emittedColor(
  led: THREE.Color,
  face: THREE.Color,
  faceKind: FaceKind,
  lightMode: LightModeId,
): THREE.Color {
  // 30 mm plexi (faceKind "none") is coloured acrylic all the way through, so
  // its light leaves in the plexi's own colour.
  if (faceKind === "none") return filteredThroughFace(led, face);
  return faceKind === "acrylic" && lightMode === "front" ? filteredThroughFace(led, face) : led;
}

function buildFaceMat(
  faceKind: FaceKind,
  matOpt: MaterialOption,
  faceColor: THREE.Color,
  glowColor: THREE.Color,
  emissiveIntensity: number,
  isIlluminated: boolean,
): THREE.MeshPhysicalMaterial {
  if (faceKind === "acrylic" || faceKind === "print") {
    const look = faceKind === "acrylic" ? ACRYLIC_FACE : PRINT_FACE;
    return new THREE.MeshPhysicalMaterial({
      color: faceColor,
      // Only an acrylic face lets light out; a print is opaque ink.
      emissive: faceKind === "acrylic" ? filteredThroughFace(glowColor, faceColor) : new THREE.Color(0x000000),
      emissiveIntensity: faceKind === "acrylic" ? emissiveIntensity : 0,
      metalness: 0,
      ...look,
    });
  }
  // Same material as the return (or 30 mm plexi, which is all one piece).
  return buildPhysicalMat(matOpt, faceColor, glowColor, emissiveIntensity, false, isIlluminated);
}

type MaterialTriple = {
  sideMat:  THREE.MeshPhysicalMaterial;
  backMat:  THREE.MeshPhysicalMaterial;
  frontMat: THREE.MeshPhysicalMaterial;
};

function buildMaterialTriple(
  matOpt: MaterialOption,
  baseColor: THREE.Color,
  glowColor: THREE.Color,
  ls: LightSettings,
  isIlluminated: boolean,
  faceColor: THREE.Color = baseColor,
  faceKind: FaceKind = "none",
  /** What the face emits, when it is not the same light as the returns. */
  faceGlow: THREE.Color = glowColor,
): MaterialTriple {
  return {
    // The return — its own colour, its own material.
    sideMat:  buildPhysicalMat(matOpt, baseColor.clone(), glowColor.clone(), ls.emissiveSide,  true,  isIlluminated),
    backMat:  buildPhysicalMat(matOpt, baseColor.clone(), glowColor.clone(), ls.emissiveBack,  false, isIlluminated),
    // The face — see buildFaceMat.
    frontMat: buildFaceMat(faceKind, matOpt, faceColor.clone(), faceGlow.clone(), ls.emissiveFront, isIlluminated),
  };
}

// material array index order must match MATERIAL_GROUP
function toMaterialArray(t: MaterialTriple): THREE.MeshPhysicalMaterial[] {
  const arr: THREE.MeshPhysicalMaterial[] = [];
  arr[MATERIAL_GROUP.SIDE]  = t.sideMat;
  arr[MATERIAL_GROUP.BACK]  = t.backMat;
  arr[MATERIAL_GROUP.FRONT] = t.frontMat;
  return arr;
}

function disposeMaterialTriple(t: MaterialTriple) {
  t.sideMat.dispose();
  t.backMat.dispose();
  t.frontMat.dispose();
}

// ── PBR texture support ───────────────────────────────────────────────────────

type TexSet = {
  /**
   * Optional: a material whose colour is the customer's choice must not carry
   * a photographed colour map. `map` MULTIPLIES the base colour, so a dark
   * photo (the composite's is a dark bronze, average rgb 60,48,26) drags every
   * colour down to near-black — which is exactly what happened to the exterior
   * composite: a red sign rendered black. Its structure comes from the normal
   * and roughness maps instead, which is what a powder-coated panel is anyway.
   */
  map?:          THREE.Texture;
  roughnessMap:  THREE.Texture;
  normalMap?:    THREE.Texture;
  metalnessMap?: THREE.Texture;
};

function configTex(
  tex:        THREE.Texture,
  colorSpace: THREE.ColorSpace,
  repeat:     number,
  aniso:      number,
) {
  tex.colorSpace = colorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = aniso;
  tex.needsUpdate = true;
}

function applyTexToMat(mat: THREE.MeshPhysicalMaterial, texSet: TexSet) {
  if (texSet.map) mat.map = texSet.map;
  mat.roughnessMap = texSet.roughnessMap;
  if (texSet.normalMap)    mat.normalMap    = texSet.normalMap;
  if (texSet.metalnessMap) mat.metalnessMap = texSet.metalnessMap;
  mat.needsUpdate = true;
}

function useTexturedTriple(
  matOpt:        MaterialOption,
  baseColor:     THREE.Color,
  glowColor:     THREE.Color,
  ls:            LightSettings,
  isIlluminated: boolean,
  texSet:        TexSet,
  repeat:        number,
  faceColor:     THREE.Color,
  faceKind:      FaceKind,
): MaterialTriple {
  const { gl } = useThree();
  const { map, roughnessMap, normalMap, metalnessMap } = texSet;

  useLayoutEffect(() => {
    const maxAniso = gl.capabilities.getMaxAnisotropy();
    if (map) configTex(map, THREE.SRGBColorSpace, repeat, maxAniso);
    configTex(roughnessMap, THREE.LinearSRGBColorSpace, repeat, maxAniso);
    if (normalMap)    configTex(normalMap,    THREE.LinearSRGBColorSpace, repeat, maxAniso);
    if (metalnessMap) configTex(metalnessMap, THREE.LinearSRGBColorSpace, repeat, maxAniso);
  }, [gl, map, roughnessMap, normalMap, metalnessMap, repeat]);

  // texSet arrives as a fresh object literal on every render, so depending on
  // it directly would rebuild (and dispose) all three GPU materials each frame.
  // Re-wrap it from the individual textures instead: same contents, stable
  // identity, and the dependency list now says what it actually depends on.
  const stableTexSet = useMemo(
    () => ({ map, roughnessMap, normalMap, metalnessMap }),
    [map, roughnessMap, normalMap, metalnessMap],
  );

  const triple = useMemo(() => {
    const t = buildMaterialTriple(matOpt, baseColor, glowColor, ls, isIlluminated, faceColor, faceKind);
    applyTexToMat(t.sideMat, stableTexSet);
    applyTexToMat(t.backMat, stableTexSet);
    // An acrylic or printed face is a different material from the return —
    // brushed aluminium or print lines on it would be the one thing that
    // gives the render away.
    if (faceKind === "same" || faceKind === "none") applyTexToMat(t.frontMat, stableTexSet);
    return t;
  }, [matOpt, baseColor, glowColor, ls, isIlluminated, stableTexSet, faceColor, faceKind]);

  useEffect(() => () => disposeMaterialTriple(triple), [triple]);

  return triple;
}

// ── Solid letter mesh ─────────────────────────────────────────────────────────

type SolidLetterMeshProps = {
  geometry: THREE.BufferGeometry;
  materials: THREE.MeshPhysicalMaterial[];
  /** The logo's artwork, printed on the face (see FaceArtwork). */
  faceMap?: THREE.Texture | null;
  /**
   * The back is a face too — a double-sided projecting sign, printed and lit
   * both ways. From behind the print is a mirror image, like the panel's shape.
   */
  doubleFace?: boolean;
};

function SolidLetterMesh({ geometry, materials, faceMap, doubleFace }: SolidLetterMeshProps) {
  const [side, back, front] = [
    materials[MATERIAL_GROUP.SIDE],
    materials[MATERIAL_GROUP.BACK],
    materials[MATERIAL_GROUP.FRONT],
  ];
  // A printed face is the face material with the design on it: the print
  // takes the place of the face colour, and where the face lets light out
  // (a front-lit acrylic face) the light comes out through the print, in its
  // colours — the way a printed shop sign glows at night.
  const printed = useMemo(() => {
    if (!faceMap) return null;
    const m = front.clone();
    m.map = faceMap;
    m.color.set(0xffffff);
    if (m.emissiveIntensity > 0) {
      m.emissiveMap = faceMap;
      m.emissiveIntensity *= PRINTED_FACE_GLOW;
    }
    m.needsUpdate = true;
    return m;
  }, [front, faceMap]);
  useEffect(() => () => printed?.dispose(), [printed]);

  // The back face of a double-sided sign carries the same print, seen from
  // behind — a mirror image. That is how a projecting sign is made: the panel
  // follows the logo, so from the other side its shape is mirrored too, and
  // only the mirrored print fits it. The back cap has the same UVs as the
  // front, so the face material itself, seen from behind, is that mirror.
  const backFace = doubleFace ? printed : null;

  const list = useMemo(() => {
    const arr: THREE.MeshPhysicalMaterial[] = [];
    arr[MATERIAL_GROUP.SIDE] = side;
    arr[MATERIAL_GROUP.BACK] = doubleFace ? (backFace ?? printed ?? front) : back;
    arr[MATERIAL_GROUP.FRONT] = printed ?? front;
    return arr;
  }, [side, back, front, printed, backFace, doubleFace]);

  return <mesh geometry={geometry} material={list} castShadow receiveShadow />;
}

/**
 * A lit print glows in its own colours, which are already saturated — at the
 * full strength of a plain white face the bloom would wash them out to white.
 */
const PRINTED_FACE_GLOW = 1.1;

/**
 * Loads the logo's face picture and lays it over the front caps. Those caps
 * carry the outline's own coordinates as UVs (ExtrudeGeometry's default), and
 * the outline spans 0…aspect × 0…1 logo heights at GLYPH_SIZE — so scaling
 * the texture by that box puts every pixel of the design exactly where it
 * was on the logo.
 */
function FaceArtwork({
  url,
  aspect,
  box,
  children,
}: {
  url: string;
  aspect: number;
  /** The part of the outline the picture covers — the outline's own box when left out. */
  box?: LogoBox | null;
  children: (map: THREE.Texture) => React.ReactNode;
}) {
  const texture = useTexture(url);
  const { gl } = useThree();
  const map = useMemo(() => {
    const t = texture.clone();
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    const b = box ?? { x0: 0, y0: 0, x1: aspect, y1: 1 };
    const bw = Math.max(1e-6, b.x1 - b.x0);
    const bh = Math.max(1e-6, b.y1 - b.y0);
    t.repeat.set(1 / (bw * GLYPH_SIZE), 1 / (bh * GLYPH_SIZE));
    t.offset.set(-b.x0 / bw, -b.y0 / bh);
    t.anisotropy = gl.capabilities.getMaxAnisotropy();
    t.needsUpdate = true;
    return t;
  }, [texture, aspect, box, gl]);
  useEffect(() => () => map.dispose(), [map]);
  return <>{children(map)}</>;
}

/** The face artwork when there is one; nothing to wait for when there is not. */
function MaybeFaceArtwork({
  url,
  aspect,
  box,
  children,
}: {
  url: string | null | undefined;
  aspect: number;
  box?: LogoBox | null;
  children: (map: THREE.Texture | null) => React.ReactNode;
}) {
  return url ? <FaceArtwork url={url} aspect={aspect} box={box}>{children}</FaceArtwork> : <>{children(null)}</>;
}

type TexLetterProps = {
  faceMap?:      THREE.Texture | null;
  doubleFace?:   boolean;
  matOpt:        MaterialOption;
  baseColor:     THREE.Color;
  glowColor:     THREE.Color;
  ls:            LightSettings;
  isIlluminated: boolean;
  geometry:      THREE.BufferGeometry;
  faceColor:     THREE.Color;
  faceKind:      FaceKind;
};

function ThreeDLetters({ matOpt, baseColor, glowColor, ls, isIlluminated, geometry, faceColor, faceKind, faceMap, doubleFace }: TexLetterProps) {
  // No colour map (see TexSet.map): the print photo averages a greenish
  // grey (rgb 141,147,128), which turned a yellow print olive and every other
  // colour a shade darker than its swatch. The layer lines are relief — the
  // normal and roughness maps carry them.
  const [roughMap, normalMap] = useTexture([
    "/textures/3dtlac/roughness.jpg",
    "/textures/3dtlac/normal.jpg",
  ]);
  const triple = useTexturedTriple(
    matOpt, baseColor, glowColor, ls, isIlluminated,
    { roughnessMap: roughMap, normalMap },
    THREED_REPEAT,
    faceColor,
    faceKind,
  );
  return <SolidLetterMesh geometry={geometry} materials={toMaterialArray(triple)} faceMap={faceMap} doubleFace={doubleFace} />;
}

type LetterVariantProps = TexLetterProps & {
  material: string;
  fallback: THREE.MeshPhysicalMaterial[];
};

function LetterVariant({ material, fallback, geometry, ...rest }: LetterVariantProps) {
  const fallbackMesh = <SolidLetterMesh geometry={geometry} materials={fallback} faceMap={rest.faceMap} doubleFace={rest.doubleFace} />;

  // Alurol has no texture on purpose: it is a lacquered aluminium band with
  // a smooth, glossy finish, and a brushed-metal map is exactly what it is not.
  if (material === "print3d" || material === "print3d-solid") {
    return <Suspense fallback={fallbackMesh}><ThreeDLetters geometry={geometry} {...rest} /></Suspense>;
  }
  return fallbackMesh;
}

// ── TTF geometry host ─────────────────────────────────────────────────────────
// Suspends on the TTF fetch for `fontFile` (cached after first use — see
// letterGeometry.ts), then builds the solid extrusion. Kept in its own
// Suspense boundary (see SceneContent) so switching fonts only hides the
// letters themselves, never the rest of the scene (lights/HDRI/controls).

// What the sign is made of — a text in a font, or the customer's logo — as
// rows of shapes, and how tall the thing the customer orders the height of
// is in those shapes' units: a text's capital, a logo's whole height.
export type SignSource =
  | { kind: "text"; fontFile: string; text: string }
  | { kind: "logo"; outline: LogoOutline };

type ShapesRender = (lines: ShapeLines, unitHeight: number) => React.ReactNode;

function TextShapes({ fontFile, text, children }: { fontFile: string; text: string; children: ShapesRender }) {
  const font = useTTFFont(fontFile);
  const lines = useMemo(() => textShapeLines(font, text), [font, text]);
  return <>{children(lines, capHeightLocal(font))}</>;
}

function LogoShapes({ outline, children }: { outline: LogoOutline; children: ShapesRender }) {
  const lines = useMemo(() => logoShapeLines(outline), [outline]);
  return <>{children(lines, GLYPH_SIZE)}</>;
}

/** Suspends while a text's font loads; a logo is there at once. */
function SignShapes({ source, children }: { source: SignSource; children: ShapesRender }) {
  return source.kind === "logo"
    ? <LogoShapes outline={source.outline}>{children}</LogoShapes>
    : <TextShapes fontFile={source.fontFile} text={source.text}>{children}</TextShapes>;
}

type LetterGeometryHostProps = {
  lines: ShapeLines;
  /** How tall, in the shapes' own units, the part whose height is ordered is. */
  unitHeight: number;
  /** Ordered letter height — the cap height, in millimetres. */
  heightMm: number;
  /** Depth of the build in world units, already at true scale. */
  worldDepth: number;
  material: string;
  matOpt: MaterialOption;
  baseColor: THREE.Color;
  glowColor: THREE.Color;
  ls: LightSettings;
  isIlluminated: boolean;
  faceColor: THREE.Color;
  faceKind: FaceKind;
  fallbackTriple: MaterialTriple;
  /** A logo's own artwork, printed on the face. */
  faceMap?: THREE.Texture | null;
  doubleFace?: boolean;
  onFailedGlyphs?: (count: number) => void;
  /** The sign's size on the wall, in world units — for framing the camera. */
  onBounds?: (bounds: { width: number; height: number }) => void;
};

function LetterGeometryHost({
  lines, unitHeight, heightMm, worldDepth, material, matOpt, baseColor, glowColor, ls, isIlluminated,
  faceColor, faceKind, fallbackTriple, faceMap, doubleFace, onFailedGlyphs, onBounds,
}: LetterGeometryHostProps) {
  // True scale: the capital of THIS font (or the whole logo) is made exactly
  // as tall as ordered, in the same millimetres the brick wall is drawn in
  // (components/three/scale.ts). The geometry is built at the font's own size
  // and scaled as a whole, so its depth has to be given in that unscaled space.
  const signScale = mmToUnits(heightMm) / unitHeight;
  const localDepth = Math.max(MIN_DEPTH_UNITS, worldDepth / signScale);

  const build = useMemo(
    () => buildSolidGeometry(lines, localDepth),
    [lines, localDepth],
  );

  // How big the sign is on the wall, so the camera can stand back far enough
  // to see all of it — instead of the sign being shrunk to fit, which is what
  // used to throw its size against the bricks off.
  useEffect(() => {
    const g = build.geometry;
    if (!g || !onBounds) return;
    g.computeBoundingBox();
    const bb = g.boundingBox;
    if (!bb) return;
    onBounds({
      width: (bb.max.x - bb.min.x) * signScale,
      height: (bb.max.y - bb.min.y) * signScale,
    });
  }, [build, signScale, onBounds]);

  useEffect(() => {
    if (build.failedCount > 0) onFailedGlyphs?.(build.failedCount);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [build]);

  useEffect(() => {
    return () => build.geometry?.dispose();
  }, [build]);

  if (!build.geometry) return null; // every glyph in the string failed to extrude

  return (
    <group scale={signScale}>
      <LetterVariant
        material={material}
        fallback={toMaterialArray(fallbackTriple)}
        matOpt={matOpt}
        baseColor={baseColor}
        glowColor={glowColor}
        ls={ls}
        isIlluminated={isIlluminated}
        geometry={build.geometry}
        faceColor={faceColor}
        faceKind={faceKind}
        faceMap={faceMap}
        doubleFace={doubleFace}
      />
    </group>
  );
}

// ── Neon plex ───────────────────────────────────────────────────────────────
// LED neon flex bent along the logo's lines, on a panel of clear acrylic cut
// round the whole design (lib/logo.ts plate). The acrylic is barely there by
// day — a glint on its polished edge — and the tube is the light.

/** The clear acrylic a neon is mounted on, in mm. */
const NEON_PLATE_MM = 8;
/** Half the width of the neon flex (it is about 8 mm across), in mm. */
const NEON_TUBE_RADIUS_MM = 4;
/** Distance holders between the acrylic and the wall, in mm. */
export const NEON_STANDOFF_MM = 20;

/** A logo contour as points along it, in the shapes' own units. */
function contourPoints(c: LogoContour, spacing: number): THREE.Vector2[] {
  const path = new THREE.Path();
  path.moveTo(c.x * GLYPH_SIZE, c.y * GLYPH_SIZE);
  for (const sg of c.segments) {
    if (sg.t === "Q") path.quadraticCurveTo(sg.cx * GLYPH_SIZE, sg.cy * GLYPH_SIZE, sg.x * GLYPH_SIZE, sg.y * GLYPH_SIZE);
    else path.lineTo(sg.x * GLYPH_SIZE, sg.y * GLYPH_SIZE);
  }
  const n = Math.round(Math.min(900, Math.max(24, path.getLength() / spacing)));
  return path.getSpacedPoints(n).slice(0, -1);
}

type NeonSignProps = {
  /** The acrylic panel, framed so its height is the ordered height. */
  plate: LogoOutline;
  /** The lines the tube follows — in the panel's units. */
  lines: LogoOutline;
  heightMm: number;
  color: THREE.Color;
  /** How brightly the tube glows: low by day, full at night. */
  glow: number;
  /** How dark the panel's own shadow on the wall is — strong by day, faint at night. */
  shade: number;
  onBounds?: (bounds: { width: number; height: number }) => void;
};

// Where the key light comes from (see the directionalLight in SceneContent):
// the clear panel's shadow is thrown down and to the right by the same amount.
const NEON_KEY_DIR = new THREE.Vector3(-3.2, 4.6, 3.4).normalize();
// Copies of the panel's shadow, spread a little, so its edge is soft.
const NEON_SHADE_TAPS: Array<[number, number]> = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7]];

function NeonSign({ plate, lines, heightMm, color, glow, shade, onBounds }: NeonSignProps) {
  const shapes = useMemo(() => logoShapeLines(plate), [plate]);
  const scale = mmToUnits(heightMm) / GLYPH_SIZE;
  const depth = mmToUnits(NEON_PLATE_MM) / scale;
  const radius = mmToUnits(NEON_TUBE_RADIUS_MM) / scale;
  const build = useMemo(() => buildSolidGeometry(shapes, depth), [shapes, depth]);

  // buildSolidGeometry centres the panel on its box; the tubes are moved by
  // the same amount so they stay on the design.
  const centre = useMemo(() => {
    const box = new THREE.Box2();
    for (const sh of shapes.flat()) for (const pt of sh.getPoints(12)) box.expandByPoint(pt);
    return box.getCenter(new THREE.Vector2());
  }, [shapes]);

  const tubes = useMemo(() => {
    const out: THREE.TubeGeometry[] = [];
    for (const part of lines.parts) {
      for (const c of [part.outer, ...part.holes]) {
        const pts = contourPoints(c, radius * 1.2);
        if (pts.length < 3) continue;
        const curve = new THREE.CatmullRomCurve3(
          pts.map((p) => new THREE.Vector3(p.x - centre.x, p.y - centre.y, depth / 2 + radius)),
          true,
          "centripetal",
        );
        out.push(new THREE.TubeGeometry(curve, Math.min(1400, pts.length * 2), radius, 10, true));
      }
    }
    return out;
  }, [lines, centre, depth, radius]);
  useEffect(() => () => tubes.forEach((g) => g.dispose()), [tubes]);
  useEffect(() => () => build.geometry?.dispose(), [build]);

  useEffect(() => {
    const g = build.geometry;
    if (!g || !onBounds) return;
    g.computeBoundingBox();
    const bb = g.boundingBox;
    if (bb) onBounds({ width: (bb.max.x - bb.min.x) * scale, height: (bb.max.y - bb.min.y) * scale });
  }, [build, scale, onBounds]);

  const acrylic = useMemo(
    () => new THREE.MeshPhysicalMaterial({
      // Clear cast acrylic: see-through, with sharp reflections of the room on
      // its face and a faint green-blue cast where light runs through its
      // thickness, like real plexi at its cut edge.
      color: 0xffffff,
      metalness: 0,
      roughness: 0.02,
      transmission: 1,
      thickness: depth,
      ior: 1.49,
      attenuationColor: new THREE.Color(0xd8f0ec),
      attenuationDistance: depth * 6,
      specularIntensity: 1,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      envMapIntensity: 3,
    }),
    [depth],
  );
  useEffect(() => () => acrylic.dispose(), [acrylic]);

  // Clear acrylic still throws a shadow: light bends at its edges and loses a
  // little in the sheet, so the wall behind gets a pale copy of the panel with
  // a darker rim. A shadow map knows only opaque, so it is drawn here instead —
  // the panel's outline laid on the wall, shifted along the key light.
  const shadeGeo = useMemo(() => {
    const g = new THREE.ShapeGeometry(shapes.flat());
    g.translate(-centre.x, -centre.y, 0);
    return g;
  }, [shapes, centre]);
  useEffect(() => () => shadeGeo.dispose(), [shadeGeo]);
  const wallGap = depth / 2 + mmToUnits(NEON_STANDOFF_MM) / scale;
  const shadeAt = {
    x: (-NEON_KEY_DIR.x / NEON_KEY_DIR.z) * wallGap,
    y: (-NEON_KEY_DIR.y / NEON_KEY_DIR.z) * wallGap,
    z: -wallGap + mmToUnits(1) / scale,
  };
  const blur = mmToUnits(3) / scale;
  const shadeMat = useMemo(
    () => new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: shade / NEON_SHADE_TAPS.length * 2.2,
      depthWrite: false,
    }),
    [shade],
  );
  useEffect(() => () => shadeMat.dispose(), [shadeMat]);

  // The cut edges of the sheet catch the light — they are what shows a clear
  // panel is there at all.
  const edges = useMemo(() => (build.geometry ? new THREE.EdgesGeometry(build.geometry, 35) : null), [build]);
  useEffect(() => () => edges?.dispose(), [edges]);
  const edgeMat = useMemo(
    () => new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false }),
    [],
  );
  useEffect(() => () => edgeMat.dispose(), [edgeMat]);

  // The silicone of the flex is the colour of its light; lit, the light
  // itself — over 1, so the bloom pass turns it into a glow.
  const tube = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({
      color: color.clone().lerp(new THREE.Color(0xffffff), 0.45),
      emissive: color,
      emissiveIntensity: glow,
      roughness: 0.35,
      metalness: 0,
    });
    m.toneMapped = glow <= 1;
    return m;
  }, [color, glow]);
  useEffect(() => () => tube.dispose(), [tube]);

  if (!build.geometry) return null;
  return (
    <group scale={scale}>
      {shade > 0 && NEON_SHADE_TAPS.map(([dx, dy], i) => (
        <mesh
          key={`s${i}`}
          geometry={shadeGeo}
          material={shadeMat}
          position={[shadeAt.x + dx * blur, shadeAt.y + dy * blur, shadeAt.z]}
          renderOrder={-1}
        />
      ))}
      <mesh geometry={build.geometry} material={acrylic} castShadow={false} receiveShadow />
      {edges && <lineSegments geometry={edges} material={edgeMat} />}
      {tubes.map((g, i) => (
        <mesh key={i} geometry={g} material={tube} castShadow />
      ))}
    </group>
  );
}

// ── Projecting sign bracket ────────────────────────────────────────────────
// A flat bar against the wall and two arms out to the sign's near edge, in
// the sign's frame colour — what a svetelná vystrčka hangs on.

// The arms reach the sign itself, not the box round it: a logo-shaped sign
// is rarely straight along the edge by the wall, so each arm is measured — a
// ray from the wall at its height to the first part of the sign it meets —
// and stretched to it, a little way in. Where an arm's height finds only air
// (a gap between letters), it moves up or down to the nearest material.
const ARM_INSET_MM = 12;
const ARM_TRIES = [0, 0.04, -0.04, 0.08, -0.08, 0.12, -0.12, 0.17, -0.17, 0.22, -0.22];

function BladeBracket({
  signHeight,
  reach,
  color,
  sign,
}: {
  signHeight: number;
  /** Where the sign's box begins — the arms' length until they are measured. */
  reach: number;
  color: THREE.Color;
  /** The sign, to measure the arms against. */
  sign: React.RefObject<THREE.Group | null>;
}) {
  const bar = mmToUnits(36);
  const plateW = mmToUnits(70);
  const plateT = mmToUnits(10);
  const armY = signHeight * 0.3;
  const inset = mmToUnits(ARM_INSET_MM);
  const self = useRef<THREE.Group>(null);
  const [arms, setArms] = useState<Array<{ y: number; len: number }>>([
    { y: armY, len: reach + inset },
    { y: -armY, len: reach + inset },
  ]);
  const tick = useRef(0);
  useFrame(() => {
    // The sign settles over a few frames (fonts, <Center>); measuring every
    // few frames keeps up with it at no real cost.
    if (tick.current++ % 12 !== 0) return;
    const host = self.current;
    const target = sign.current;
    if (!host || !target) return;
    host.updateWorldMatrix(true, false);
    target.updateWorldMatrix(true, true);
    const ray = new THREE.Raycaster();
    const next = [armY, -armY].map((y0) => {
      for (const t of ARM_TRIES) {
        const y = y0 + t * signHeight;
        const from = host.localToWorld(new THREE.Vector3(0, y, 0));
        const to = host.localToWorld(new THREE.Vector3(0, y, 1));
        ray.set(from, to.sub(from).normalize());
        ray.far = reach + signHeight * 40;
        const hit = ray.intersectObject(target, true)[0];
        if (hit) return { y, len: host.worldToLocal(hit.point.clone()).z + inset };
      }
      return { y: y0, len: reach + inset };
    });
    const moved = next.some((a, i) => Math.abs(a.y - arms[i].y) > 1e-4 || Math.abs(a.len - arms[i].len) > 1e-4);
    if (moved) setArms(next);
  });
  const material = useMemo(
    () => new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.35 }),
    [color],
  );
  useEffect(() => () => material.dispose(), [material]);
  const top = Math.max(...arms.map((a) => a.y));
  const bottom = Math.min(...arms.map((a) => a.y));
  return (
    <group ref={self}>
      <mesh position={[0, (top + bottom) / 2, plateT / 2]} material={material} castShadow receiveShadow>
        <boxGeometry args={[plateW, top - bottom + bar * 2.4, plateT]} />
      </mesh>
      {arms.map((a, i) => (
        <mesh key={i} position={[0, a.y, a.len / 2]} material={material} castShadow receiveShadow>
          <boxGeometry args={[bar, bar, Math.max(bar, a.len)]} />
        </mesh>
      ))}
    </group>
  );
}

// ── Halo wall glow ────────────────────────────────────────────────────────────
// The glow plane. It hangs flat on the wall, behind the letters and outside
// <Center>, so it is never part of the group's bounding box — dropping it
// inside would shift the sign's own centring and re-frame the shot.
//
// The letter geometry is centred on its own bounding box (letterGeometry.ts),
// and this texture is built from the same glyph outlines around the same
// centre, so both line up by construction at any scale.

type HaloGlowProps = {
  lines: ShapeLines;
  unitHeight: number;
  color: THREE.Color;
  gain: number;
  /** Ordered letter height in mm — the glow is scaled exactly like the letters. */
  heightMm: number;
  /** How far the light spreads past the letter's edge, in mm. */
  reachMm: number;
  y: number;
  z: number;
};

function HaloGlow({ lines, unitHeight, color, gain, heightMm, reachMm, y, z }: HaloGlowProps) {
  const scale = mmToUnits(heightMm) / unitHeight;
  // The light's reach is a real distance: what LEDs a few centimetres off the
  // wall throw, the same for a 12 cm letter as for a 2 m one.
  const reach = mmToUnits(reachMm) / scale;
  const build = useMemo(() => buildHaloGlowTexture(lines, reach), [lines, reach]);

  useEffect(() => () => build.texture?.dispose(), [build]);

  // Over 1 on purpose — see HALO_GLOW_GAIN / HALO_GLOW_WHITE_MIX.
  const tint = useMemo(
    () => color.clone().lerp(new THREE.Color(0xffffff), HALO_GLOW_WHITE_MIX).multiplyScalar(gain),
    [color, gain],
  );

  if (!build.texture) return null;

  return (
    <mesh position={[0, y, z]} scale={scale} renderOrder={-1}>
      <planeGeometry args={[build.width, build.height]} />
      <meshBasicMaterial
        map={build.texture}
        color={tint}
        blending={THREE.AdditiveBlending}
        transparent
        depthWrite={false}
        toneMapped={false}
      />
    </mesh>
  );
}

// ── Placing the sign on the customer's own photo ──────────────────────────────
// With a real wall behind it the sign has somewhere it belongs — over the
// door, above the window — so it can be dragged there and left there.
//
// The drag is read off the canvas element, not off the letters: the strokes of
// a script face are a few pixels wide, and hunting for one to grab is not what
// "drag it where you want it" should feel like. Anywhere in the preview works,
// which is also why OrbitControls is switched off while placing — one drag,
// one meaning.
//
// The grab cursor and the touch-action that stops a drag from scrolling the
// page are set as CSS on the wrapper and the canvas (see PLACING_CLASSES and
// the Canvas style below), not by reaching into the renderer from an effect.
export type DragTarget = "sign" | "background";

type PlacementProps = {
  offset: { x: number; y: number };
  onOffsetChange: (offset: { x: number; y: number }) => void;
  /** Where the photo sits behind the sign, in world units. */
  photoOffset: { x: number; y: number };
  onPhotoOffsetChange?: (offset: { x: number; y: number }) => void;
  /** What a plain drag moves — the mouse's right button always moves the photo. */
  target: DragTarget;
  /** World size of the photo plane, for how far it can be pushed. */
  photoSize: [number, number];
};

/** How much of the framed view the sign may be dragged out to (0.5 = the edge). */
const PLACEMENT_REACH = 0.45;

function SignPlacement({
  offset,
  onOffsetChange,
  photoOffset,
  onPhotoOffsetChange,
  target,
  photoSize,
}: PlacementProps) {
  const { gl, camera, size } = useThree();

  // Read inside the pointer handlers without re-attaching them mid-drag.
  const offsetRef = useRef(offset);
  const changeRef = useRef(onOffsetChange);
  const photoRef  = useRef(photoOffset);
  const photoChangeRef = useRef(onPhotoOffsetChange);
  const targetRef = useRef(target);
  useEffect(() => { offsetRef.current = offset; }, [offset]);
  useEffect(() => { changeRef.current = onOffsetChange; }, [onOffsetChange]);
  useEffect(() => { photoRef.current = photoOffset; }, [photoOffset]);
  useEffect(() => { photoChangeRef.current = onPhotoOffsetChange; }, [onPhotoOffsetChange]);
  useEffect(() => { targetRef.current = target; }, [target]);

  useEffect(() => {
    const el = gl.domElement;

    // One pixel of drag, in world units at the wall's distance — whatever is
    // being dragged follows the pointer exactly, at any canvas size.
    const distance = camera.position.distanceTo(new THREE.Vector3(...CAMERA_TARGET));
    const visibleHeight = 2 * Math.tan((CAMERA_FOV * Math.PI) / 360) * distance;
    const visibleWidth  = visibleHeight * (size.width / size.height);
    const worldPerPx = visibleHeight / size.height;

    // The sign may be pushed most of the way to the edge of the shot; the
    // photo only as far as it has spare image — past that it would slide off
    // its own frame and show the painted wall behind it.
    const signReach  = { x: visibleWidth * PLACEMENT_REACH, y: visibleHeight * PLACEMENT_REACH };
    const photoReach = {
      x: Math.max(0, (photoSize[0] - visibleWidth) / 2),
      y: Math.max(0, (photoSize[1] - visibleHeight) / 2),
    };
    const clamp = (v: number, limit: number) => Math.min(limit, Math.max(-limit, v));

    let pointerId: number | null = null;
    let movingPhoto = false;
    let startX = 0;
    let startY = 0;
    let startOffset = offsetRef.current;

    function onDown(e: PointerEvent) {
      // Left button (or one finger) only: the right button and two fingers
      // turn the view through OrbitControls, the same as on a painted wall.
      // What the drag moves is the picker's choice — sign or photo.
      if (e.button !== 0) return;
      const wantsPhoto = targetRef.current === "background";
      movingPhoto = wantsPhoto && !!photoChangeRef.current;
      if (wantsPhoto && !movingPhoto) return;

      pointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      startOffset = movingPhoto ? photoRef.current : offsetRef.current;
      // Capture keeps the drag alive when the pointer leaves the canvas. It can
      // throw for a pointer the browser no longer tracks — the drag still works
      // through the listeners, so that is not worth an error in the console.
      try { el.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    }

    function onMove(e: PointerEvent) {
      if (pointerId !== e.pointerId) return;
      const reach = movingPhoto ? photoReach : signReach;
      const next = {
        x: clamp(startOffset.x + (e.clientX - startX) * worldPerPx, reach.x),
        // Screen y grows downward, the scene's does not.
        y: clamp(startOffset.y - (e.clientY - startY) * worldPerPx, reach.y),
      };
      if (movingPhoto) photoChangeRef.current?.(next);
      else             changeRef.current(next);
    }

    function onUp(e: PointerEvent) {
      if (pointerId !== e.pointerId) return;
      pointerId = null;
      movingPhoto = false;
      try {
        if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      } catch { /* already released */ }
    }

    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);

    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
    };
  }, [gl, camera, size.width, size.height, photoSize]);

  return null;
}

// ── Component types ───────────────────────────────────────────────────────────

type LetterSceneProps = {
  text: string;
  /** The customer's logo — made instead of the text when there is one. */
  logo?: LogoOutline | null;
  /** The logo's artwork, printed on its face — when the customer wants it so. */
  logoFace?: string | null;
  /** The part of the logo's outline that picture covers — its own box when left out. */
  logoFaceBox?: LogoBox | null;
  /**
   * How the sign is mounted: flat on the wall, or as a projecting sign
   * (svetelná vystrčka) standing out from it on a bracket.
   */
  mount?: "wall" | "blade";
  /** A projecting sign printed and lit on both faces, or on one. */
  bladeSides?: BladeSides;
  /**
   * Neon plex: `logo` is then the clear acrylic panel, and the neon tube runs
   * along these lines in this colour.
   */
  neon?: { lines: LogoOutline; color: string } | null;
  /** Preview-only: the part of the frame shown, zoomed in with the mouse wheel. */
  zoom?: ZoomView;
  /** Preview-only: the surface the sign is shown against. */
  wall?: Wall;
  /** Preview-only: object URL of the customer's own photo, if they picked one. */
  backgroundUrl?: string | null;
  font: string;
  lightColor: string;
  /** The return (side) colour. */
  letterColor: string;
  /** The face colour — the return's when the build has no separate face. */
  faceColor?: string;
  thickness: number;
  material: string;       // MaterialOption.id
  signType: SignType;
  lightMode: LightModeId;
  height: number;
  previewMode: "day" | "night";
  /**
   * How dark the night is, 0–1 (only read at night). 0 is dusk — the LEDs are
   * on but the wall is still in daylight; 1 is a dark street where the sign is
   * the only light. Defaults to DEFAULT_NIGHT_LEVEL.
   */
  nightLevel?: number;
  /** Preview-only: where on the wall the sign sits, in world units. */
  offset?: { x: number; y: number };
  /** Preview-only: how far the customer's photo has been pushed behind it. */
  photoOffset?: { x: number; y: number };
  onPhotoOffsetChange?: (offset: { x: number; y: number }) => void;
  /** What a plain drag moves while placing. */
  dragTarget?: DragTarget;
  /**
   * Passing this turns on placement: the sign can be dragged across the
   * backdrop. Set only with the customer's own photo behind it, where the
   * sign has a real place to be put.
   */
  onOffsetChange?: (offset: { x: number; y: number }) => void;
  onFailedGlyphs?: (count: number) => void;
};

// ── Camera framing ─────────────────────────────────────────────────────────────
// Keeps the whole sign in view without changing its size: the sign is at true
// scale, so the camera moves instead. Only the distance changes — the angle
// the customer dragged the view to is kept.
//
// On the customer's own photo the camera does NOT move: the photo is sized to
// a fixed view, so moving the camera would zoom the photo along with the sign
// and the letters would never look any bigger against it. There the sign
// simply grows and shrinks at true scale in front of a photo that shows
// roughly two metres of wall.
function framingDistance(
  bounds: { width: number; height: number },
  heightMm: number,
  aspect: number,
): number {
  const perUnitHeight = 2 * Math.tan((CAMERA_FOV * Math.PI) / 360);
  const fill = Math.min(
    FRAME_FILL_MAX,
    Math.max(FRAME_FILL_MIN, FRAME_FILL_AT_300MM * Math.pow(heightMm / 300, FRAME_FILL_CURVE)),
  );
  const byHeight = bounds.height / (fill * perUnitHeight);
  const byWidth = bounds.width / (FRAME_WIDTH_FILL * perUnitHeight * Math.max(0.5, aspect));
  return Math.max(FRAME_MIN_DISTANCE, byHeight, byWidth);
}

function FramingRig({ distance }: { distance: number }) {
  const { camera } = useThree();
  const target = useMemo(() => new THREE.Vector3(...CAMERA_TARGET), []);
  const settled = useRef(false);
  const offset = useMemo(() => new THREE.Vector3(), []);

  useFrame(() => {
    offset.copy(camera.position).sub(target);
    const current = offset.length();
    // The first framing snaps — a page that opens by zooming in on its own
    // would look like it is still loading.
    const next = settled.current ? current + (distance - current) * FRAME_EASE : distance;
    settled.current = true;
    if (Math.abs(next - current) < 1e-4) return;
    offset.setLength(next);
    camera.position.copy(target).add(offset);
  });

  return null;
}

// ── Viewing cone ─────────────────────────────────────────────────────────────
// The orbit's own limits are a box — so much sideways, so much up — and in its
// corners (far round AND far up) the edge of the picture looks along the wall,
// past its end, into nothing. This keeps the camera inside a cone round the
// wall's normal instead: as far round as the picture allows in any direction.
const VIEW_CONE = 1.08; // ~62°; the picture's own corner adds ~26° to that

function ViewCone({ wallYaw }: { wallYaw: number }) {
  const { camera } = useThree();
  const target = useMemo(() => new THREE.Vector3(...CAMERA_TARGET), []);
  const v = useMemo(() => new THREE.Vector3(), []);
  const n = useMemo(() => new THREE.Vector3(), []);
  const side = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    n.set(Math.sin(wallYaw), 0, Math.cos(wallYaw));
    v.copy(camera.position).sub(target);
    const len = v.length();
    if (len < 1e-6) return;
    const cos = v.dot(n) / len;
    if (cos >= Math.cos(VIEW_CONE)) return;
    side.copy(v).addScaledVector(n, -v.dot(n));
    if (side.lengthSq() < 1e-12) return;
    side.normalize();
    v.copy(n).multiplyScalar(Math.cos(VIEW_CONE)).addScaledVector(side, Math.sin(VIEW_CONE)).multiplyScalar(len);
    camera.position.copy(target).add(v);
  });
  return null;
}

// ── Wheel zoom ────────────────────────────────────────────────────────────────
// Zooming is a crop of the framed view, not a camera move: the rectangle
// (x, y from the top-left, s its size — all as fractions of the full frame) is
// what fills the canvas. So the point under the cursor stays put as the wheel
// turns, the orbit and framing above keep working exactly as before, and the
// customer's photo zooms together with the sign.
export type ZoomView = { x: number; y: number; s: number };
export const FULL_VIEW: ZoomView = { x: 0, y: 0, s: 1 };

function ZoomCrop({ view }: { view: ZoomView }) {
  const { camera, size } = useThree();
  const cur = useRef<ZoomView>({ ...view });

  useFrame(() => {
    const c = cur.current;
    const k = 0.25;
    c.x += (view.x - c.x) * k;
    c.y += (view.y - c.y) * k;
    c.s += (view.s - c.s) * k;
    const cam = camera as THREE.PerspectiveCamera;
    if (c.s > 0.999 && view.s >= 1) {
      if (cam.view?.enabled) {
        cam.clearViewOffset();
      }
      return;
    }
    cam.setViewOffset(size.width, size.height, c.x * size.width, c.y * size.height, c.s * size.width, c.s * size.height);
  });

  return null;
}

// ── Main export ───────────────────────────────────────────────────────────────

// While the sign can be placed, the preview reads as something to grab.
const PLACING_CLASSES = "cursor-grab active:cursor-grabbing";

/** 0 for white, 1 for a fully saturated LED colour. */
function colourSaturation(hex: string): number {
  const hsl = { h: 0, s: 0, l: 0 };
  new THREE.Color(safeColor(hex)).getHSL(hsl);
  return hsl.s;
}

export default function LetterScene(props: LetterSceneProps) {
  const { signType, lightMode, previewMode } = props;
  const [canvasKey, setCanvasKey] = useState(0);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const el = hostRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  // Bloom follows the colour the sign really shines in (LED through its face),
  // for the same reason the emissive headroom does.
  const shine = emittedColor(
    new THREE.Color(safeColor(props.lightColor)),
    new THREE.Color(safeColor(props.faceColor ?? props.letterColor)),
    faceKindFor(props.material, signType, lightMode),
    lightMode,
  );
  const glowSat = colourSaturation(`#${shine.getHexString()}`);
  // How bright the light is next to white light at the same drive (0–1),
  // after its colour is normalised to its strongest channel. Bloom works on
  // brightness, so a blue or red face — a quarter as bright as white — never
  // reached the threshold and looked like painted plastic rather than light.
  // The threshold is scaled down by this, and the flare up, so every colour
  // glows about as much as white does.
  const shinePeak = Math.max(shine.r, shine.g, shine.b, 1e-3);
  const shineLum = Math.min(1, Math.max(0.18,
    (0.2126 * shine.r + 0.7152 * shine.g + 0.0722 * shine.b) / shinePeak));
  // Bloom only when something is actually emitting — an illuminated sign at
  // night. In daylight the sign is switched off, so blooming a plain lit face
  // would just fog the preview.
  const bloomActive = signType === "illuminated" && previewMode === "night";
  const nightLevel = Math.min(1, Math.max(0, props.nightLevel ?? DEFAULT_NIGHT_LEVEL));
  const bloomIntensity =
    (lightMode === "back" ? BLOOM_INTENSITY_HALO : BLOOM_INTENSITY_BASE)
    * (1 + BLOOM_INTENSITY_SAT_GAIN * glowSat) * (0.4 + 0.8 * nightLevel)
    * Math.min(3, 1 / shineLum);
  const bloomRadius = lightMode === "back" ? BLOOM_RADIUS_HALO : BLOOM_RADIUS_FRONT;
  // At dusk the wall itself is still bright enough to bloom, which bleached
  // the whole picture; the threshold rises as the night lightens.
  const bloomThreshold = Math.max(0.1,
    (BLOOM_LUMINANCE_THRESHOLD + 0.35 * (1 - nightLevel)
      // A lit sign blooms a little earlier, so the light spills round the
      // letters and reads as light, not just a bright fill.
      - 0.08)
    // …and a coloured one in proportion to how much darker its light is.
    * Math.pow(shineLum, 1.5));

  return (
    <div
      ref={hostRef}
      className={`relative h-full w-full ${props.onOffsetChange ? PLACING_CLASSES : ""}`}
    >
      <Canvas
        key={canvasKey}
        camera={{ position: CAMERA_POS, fov: CAMERA_FOV, near: 0.1, far: CAMERA_FAR }}
        // preserveDrawingBuffer: the frame stays readable after it is shown, so
        // the preview can be photographed for the order (lib/sign-preview.ts).
        gl={{ antialias: true, alpha: true, powerPreference: "high-performance", preserveDrawingBuffer: true }}
        // Capped at 1.5: a 2× buffer on a wide preview, with transmission and
        // bloom on top, is more than a laptop GPU keeps up with for long.
        dpr={[1, 1.5]}
        // Plain PCF: three.js dropped the soft variant and warned about it on
        // every single frame.
        shadows="percentage"
        // Nothing is drawn while the preview is scrolled out of view.
        frameloop={visible ? "always" : "never"}
        onCreated={({ gl }) => {
          gl.toneMapping         = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = TONEMAP_EXPOSURE;
          gl.outputColorSpace    = THREE.SRGBColorSpace;
          // If the GPU drops the context (driver reset, memory pressure), start
          // a fresh canvas instead of leaving a dead one — or the whole tab.
          gl.domElement.addEventListener("webglcontextlost", (e) => {
            e.preventDefault();
            window.setTimeout(() => setCanvasKey((k) => k + 1), 300);
          }, { once: true });
        }}
        // touchAction none while placing: without it a drag on a phone is
        // taken as a page scroll and the sign never moves.
        style={{ background: "transparent", touchAction: props.onOffsetChange ? "none" : undefined }}
      >
        <Suspense fallback={null}>
          <SceneContent {...props} />
        </Suspense>

        {/* Bloom is the only post-processing pass. Always mounted (intensity
            drops to 0 when the sign is off) rather than conditionally
            mounted/unmounted — (un)mounting EffectComposer re-initialises its
            render targets, which read as a one-frame flicker/lag exactly
            when switching Svetelné/Nesvetelné or Deň/Noc. */}
        <EffectComposer frameBufferType={THREE.HalfFloatType}>
          <Bloom
            mipmapBlur
            luminanceThreshold={bloomThreshold}
            luminanceSmoothing={BLOOM_LUMINANCE_SMOOTHING}
            intensity={bloomActive ? bloomIntensity : 0}
            radius={bloomRadius}
          />
        </EffectComposer>
      </Canvas>
    </div>
  );
}

// ── Scene content ─────────────────────────────────────────────────────────────

function SceneContent({
  text,
  logo,
  logoFace,
  logoFaceBox,
  mount = "wall",
  bladeSides = 2,
  neon,
  wall = DEFAULT_WALL,
  backgroundUrl,
  font,
  lightColor,
  letterColor,
  faceColor: faceColorProp,
  thickness,
  material,
  signType,
  lightMode,
  height,
  previewMode,
  nightLevel = DEFAULT_NIGHT_LEVEL,
  offset,
  onOffsetChange,
  photoOffset,
  onPhotoOffsetChange,
  dragTarget = "sign",
  onFailedGlyphs,
  zoom = FULL_VIEW,
}: LetterSceneProps) {
  const t = useT();
  const safeText  = text?.trim() || t("Váš text");
  const isNight   = previewMode === "night";
  const isIlluminated = signType === "illuminated";
  // 0 by day, the chosen darkness by night: every light below is mixed
  // between its daylight value and its darkest-night value by this.
  // 0 % is dusk, not daylight with the LEDs on: a little darkness is always
  // there once it is night, or the lit sign bleaches against a white wall.
  const dark = isNight ? NIGHT_FLOOR + (1 - NIGHT_FLOOR) * Math.min(1, Math.max(0, nightLevel)) : 0;
  // Geometric, not linear: light falls off by the same factor for every step
  // of the slider, so 50 % already looks like evening instead of a dimmed day.
  const mix = (day: number, deepNight: number) => day * Math.pow(deepNight / day, dark);

  const fontOpt = useMemo(
    () => fontOptions.find((f) => f.id === font) ?? fontOptions[0],
    [font],
  );
  // The sign renders exactly what the customer typed, in their own casing.
  // This used to force .toUpperCase() on every non-script face, so someone who
  // typed "Kaviareň" was shown — and quoted for — "KAVIAREŇ".
  const displayText = safeText;

  const glowColor = useMemo(() => new THREE.Color(safeColor(lightColor)), [lightColor]);
  const baseColor = useMemo(() => new THREE.Color(safeColor(letterColor)), [letterColor]);
  const faceColor = useMemo(
    () => new THREE.Color(safeColor(faceColorProp ?? letterColor)),
    [faceColorProp, letterColor],
  );
  const faceKind = faceKindFor(material, signType, lightMode);

  // Headroom is judged on what the sign actually shines in: white LEDs behind
  // a red face are a red light, and have to be kept from clipping to white
  // exactly like a red LED would.
  const shineColor = useMemo(
    () => emittedColor(glowColor, faceColor, faceKind, lightMode),
    [glowColor, faceColor, faceKind, lightMode],
  );
  const lsBase = getLightingSettings(signType, lightMode, isNight, shineColor);
  // Lit 30 mm plexi: its edges carry white light too.
  const ls = faceKind === "none" && lsBase.emissiveFront > 0
    ? { ...lsBase, emissiveSide: PLEXI_EDGE_EMISSIVE * EMISSIVE_NIGHT_MULTIPLIER * EMISSIVE_BASE_INTENSITY }
    : lsBase;
  // The colour the MATERIALS emit. For 30 mm plexi that is the light after it
  // has passed through the coloured acrylic — a red plexi letter glows red,
  // not warm white on red (which read as salmon). Everything else emits the
  // LED itself and lets its face (buildFaceMat) do the filtering.
  //
  // 30 mm plexi is the exception: milky acrylic whose EDGES glow in the LED's
  // own white, with the chosen colour on its face only — the face lets the
  // light out through its colour, the sides let it out white.
  const plexiBlock = faceKind === "none";
  const materialGlow = glowColor;
  const returnColor = useMemo(
    () => (plexiBlock ? new THREE.Color(OPAL_ACRYLIC) : baseColor),
    [plexiBlock, baseColor],
  );
  const faceGlow = useMemo(
    () => (plexiBlock ? filteredThroughFace(glowColor, faceColor) : glowColor),
    [plexiBlock, glowColor, faceColor],
  );

  // Size is REAL now. The letters are scaled in LetterGeometryHost so their
  // capital is exactly as tall as ordered, measured in the same millimetres
  // as the brick wall behind them (components/three/scale.ts) — a 30 cm
  // letter spans a little over four 7 cm courses, a 5 cm one less than one.
  // Nothing is shrunk to fit any more: a long text or a big sign moves the
  // camera back instead (FramingRig below), so the size against the wall
  // stays true while the whole sign stays in view.
  const [signBounds, setSignBounds] = useState<{ width: number; height: number } | null>(null);

  // Resolve MaterialOption — falls back to first material if id unknown
  const matOpt = useMemo(
    () => MATERIALS.find((m) => m.id === material) ?? MATERIALS[0],
    [material],
  );

  // ── Geometry rebuild inputs — only text/thickness are debounced. Font
  // switches are discrete clicks (not rapid-fire like typing/dragging), so
  // the TTF fetch starts the instant a font is picked instead of waiting out
  // an artificial delay.
  const debouncedText      = useDebouncedValue(displayText, TEXT_DEBOUNCE_MS);
  const debouncedThickness = useDebouncedValue(thickness, TEXT_DEBOUNCE_MS);
  const debouncedHeight    = useDebouncedValue(height, TEXT_DEBOUNCE_MS);
  // A logo replaces the text outright; it changes by a file being picked,
  // not by typing, so it is not debounced.
  const source = useMemo<SignSource>(
    () => (logo ? { kind: "logo", outline: logo } : { kind: "text", fontFile: fontOpt.file, text: debouncedText }),
    [logo, fontOpt.file, debouncedText],
  );
  // True depth: a 60 mm profile on a 300 mm letter is a fifth of its height.
  const worldDepth = Math.max(MIN_DEPTH_UNITS, mmToUnits(debouncedThickness));

  // Fallback (non-textured) material triple — also used directly for plexi/pvc,
  // and as the <LetterVariant> Suspense fallback while a textured material loads.
  const fallbackTriple = useMemo(
    () => buildMaterialTriple(matOpt, returnColor, materialGlow, ls, isIlluminated, faceColor, faceKind, faceGlow),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [material, signType, lightColor, letterColor, faceColor, faceKind, materialGlow, returnColor, faceGlow, ls.emissiveFront, ls.emissiveSide, ls.emissiveBack],
  );

  useEffect(() => {
    return () => disposeMaterialTriple(fallbackTriple);
  }, [fallbackTriple]);

  // Park the wall just behind the sign's back face. A back-lit letter stands
  // off the wall on spacers so the light has somewhere to spread; everything
  // else is mounted close.
  const standOffMm = neon ? NEON_STANDOFF_MM : isIlluminated && lightMode === "back" ? WALL_GAP_HALO_MM : WALL_GAP_MM;
  const wallZ = -(neon ? mmToUnits(NEON_PLATE_MM) : worldDepth) / 2 - mmToUnits(standOffMm);
  const neonColor = useMemo(() => new THREE.Color(safeColor(neon?.color ?? "#ffffff")), [neon?.color]);
  const neonGlow = isIlluminated ? (isNight ? 2.4 + 1.6 * dark : 1.15) : 0.08;

  // ── A projecting sign ──
  // Hung on a bracket, at right angles to the wall. Seen square-on from the
  // street it would be one thin edge, so the wall is turned away instead (the
  // view of image 2 — the façade going off to one side, the face of the sign
  // towards the camera). On the customer's own photo the photo cannot turn:
  // the sign does, part of the way.
  const blade = mount === "blade" && !!logo && !neon;
  const signW = signBounds?.width ?? 1;
  const signH = signBounds?.height ?? 1;
  const bladeReach = mmToUnits(110) + signW * 0.08;
  const bladeCentreZ = wallZ + bladeReach + signW / 2;
  const worldYaw = blade && !backgroundUrl ? -0.62 : 0;
  const assemblyYaw = blade && backgroundUrl ? -0.9 : 0;
  // Move the turned world so the sign stays in the middle of the shot.
  const worldShift = useMemo<[number, number, number]>(() => {
    if (!blade || backgroundUrl) return [0, 0, 0];
    const c = new THREE.Vector3(0, 0, bladeCentreZ).applyAxisAngle(new THREE.Vector3(0, 1, 0), worldYaw);
    return [-c.x, 0, -c.z];
  }, [blade, backgroundUrl, bladeCentreZ, worldYaw]);

  const { size: canvasSize } = useThree();
  const viewDistance = useMemo(() => {
    if (backgroundUrl || !signBounds) return NOMINAL_VIEW_DISTANCE;
    return framingDistance(signBounds, debouncedHeight, canvasSize.width / Math.max(1, canvasSize.height));
  }, [backgroundUrl, signBounds, debouncedHeight, canvasSize.width, canvasSize.height]);
  // How much further back than usual the camera stands — the key light and its
  // shadow have to cover a correspondingly bigger stretch of wall.
  // Not clamped at 1: for a small sign the shadow map is spent on a small
  // patch of wall and stays sharp instead of smearing over metres of brick.
  const reach = Math.max(0.2, viewDistance / NOMINAL_VIEW_DISTANCE);
  const keyLight = useRef<THREE.DirectionalLight>(null);
  const bladeSign = useRef<THREE.Group>(null);
  useEffect(() => {
    // r3f sets the shadow camera's bounds but does not rebuild its projection.
    keyLight.current?.shadow.camera.updateProjectionMatrix();
  }, [reach]);

  // While something in the preview can be dragged, the left button/one finger
  // belongs to it and turning the view moves to the right button/two fingers.
  const placing = !!onOffsetChange;
  const orbitMouseButtons = useMemo(
    () => (placing ? { RIGHT: THREE.MOUSE.ROTATE } : { LEFT: THREE.MOUSE.ROTATE }),
    [placing],
  );
  const orbitTouches = useMemo(
    () => (placing ? { TWO: THREE.TOUCH.ROTATE } : { ONE: THREE.TOUCH.ROTATE }),
    [placing],
  );

  const surface = wallSurface(wall.surface);
  const wallTexture = useWallTexture(surface.id, WALL_WIDTH, WALL_HEIGHT);
  const dayTint = tintOf(wall);
  const photo = usePhotoTexture(backgroundUrl ?? null);

  // `background-size: cover`, in world units: fill the framed view, overflow
  // on the long side, never squash the photo.
  const { size: viewportSize } = useThree();
  const photoSize = useMemo<[number, number]>(() => {
    const visibleHeight =
      2 * Math.tan((CAMERA_FOV * Math.PI) / 180 / 2) * NOMINAL_VIEW_DISTANCE * PHOTO_COVER;
    const visibleWidth = visibleHeight * (viewportSize.width / Math.max(1, viewportSize.height));

    const img = photo?.texture.image as { width?: number; height?: number } | undefined;
    const aspect = img?.width && img?.height ? img.width / img.height : 16 / 9;

    const byWidth: [number, number] = [visibleWidth, visibleWidth / aspect];
    return byWidth[1] >= visibleHeight ? byWidth : [visibleHeight * aspect, visibleHeight];
  }, [photo, viewportSize.width, viewportSize.height]);

  // The wall darkens toward night: its daylight colour, mixed toward its night
  // tint taken down further for a truly dark street.
  const wallTint = useMemo(() => {
    const day = new THREE.Color(dayTint);
    const deep = day.clone().multiplyScalar(0.8 * WALL_DEEP_NIGHT_SCALE);
    return `#${day.lerp(deep, dark).getHexString()}`;
  }, [dayTint, dark]);
  const photoTint = `#${new THREE.Color("#ffffff").lerp(new THREE.Color(PHOTO_DEEP_NIGHT_TINT), dark).getHexString()}`;

  // Only the back-lit build throws light onto the wall; a front-lit one sends
  // it forward, out of its face, and leaves the wall behind it dark.
  // The darker the street, the more the same light stands out on the wall.
  const glowGain = HALO_GLOW_GAIN * (0.8 + 0.4 * dark);
  const wallGlowOn = isIlluminated && isNight && lightMode === "back";

  return (
    <>
      {/* ── Lighting — even studio fill + one key light that throws the
          letters' shadow onto the wall behind them.

          The night figures were lifted (0.35 / 0.7 / 0.12 → below) for one
          reason: a customer who picks red has to SEE red, and at night the
          scene was so dim that every body colour collapsed into the same dark
          brown. None of this touches the LEDs — the glow is material
          emissive and bloom, which are left exactly as they were. ── */}
      <ambientLight intensity={mix(LIGHT_DAY.ambient, LIGHT_DEEP_NIGHT.ambient)} />
      <directionalLight
        ref={keyLight}
        // From the upper LEFT — the side away from the camera. The face and
        // the top edges catch it, the returns the camera sees on the right
        // stay in shade, and the shadow falls down and to the right, next to
        // them: face, shaded side, shadow — the three tones that make a
        // letter read as solid. Lit from the camera's side, face and returns
        // came out the same tone.
        position={[-3.2 * reach, 4.6 * reach, 3.4 * reach]}
        // At night the sign is the light. A strong key light then throws a
        // hard second silhouette of the letters onto the wall, which no photo
        // of a lit sign has — so it is kept to a gentle fill that still shows
        // the colour of the letters.
        intensity={mix(LIGHT_DAY.key, LIGHT_DEEP_NIGHT.key)}
        // The letters always cast a shadow on the wall — lit or not, a sign
        // standing off a façade is lit by the street too.
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
        // Biases are distances, so they follow the scale of what is on screen
        // — a fixed one detaches a small letter's shadow from the letter.
        shadow-normalBias={0.02 * reach}
        shadow-camera-near={0.1 * reach}
        shadow-camera-far={26 * reach}
        shadow-camera-left={-6 * reach}
        shadow-camera-right={6 * reach}
        shadow-camera-top={6 * reach}
        shadow-camera-bottom={-6 * reach}
      />
      {/* Fill from the camera's side, low: it opens up the shaded returns
          just enough to show their colour without flattening them again. */}
      <directionalLight position={[4.5, 0.8, 2.6]} intensity={mix(LIGHT_DAY.fill, LIGHT_DEEP_NIGHT.fill)} />

      {/* The world — wall, photo and sign — turned as one for a projecting
          sign (see worldYaw), so its face is towards the camera. */}
      <group rotation={[0, worldYaw, 0]} position={worldShift}>

      {/* ── The wall the sign is mounted on ── */}
      <mesh position={[0, 0, wallZ]} receiveShadow>
        <planeGeometry args={[WALL_WIDTH, WALL_HEIGHT]} />
        <meshStandardMaterial
          // Remounted when the texture set changes: a material that gains a
          // map after it was first compiled needs a new shader program.
          key={wallTexture ? wallTexture.map.uuid : "plain"}
          map={wallTexture?.map}
          bumpMap={wallTexture?.bump}
          bumpScale={surface.bump}
          color={photo ? photo.tint : wallTint}
          roughness={photo ? 1 : surface.roughness}
          metalness={photo ? 0 : surface.metalness}
        />
      </mesh>

      {/* ── …or the customer's own photo of it ──────────────────────────────
          Its own plane in front of the painted wall rather than a swapped
          texture: the photo keeps its proportions that way, and the painted
          surface stays underneath while it loads. It receives the letters'
          shadow like any other wall, which is what makes a photo read as a
          place the sign is actually mounted. ── */}
      {photo && (
        <mesh
          position={[photoOffset?.x ?? 0, photoOffset?.y ?? 0, wallZ + PHOTO_WALL_OFFSET]}
          receiveShadow
        >
          <planeGeometry args={photoSize} />
          <meshStandardMaterial
            map={photo.texture}
            color={photoTint}
            roughness={1}
            metalness={0}
          />
        </mesh>
      )}

      {/* ── The sign and the glow it throws, as one movable thing ──────────
          Everything that IS the sign lives in this group: dragging it across
          the customer's photo has to take the wall glow and, through it, the
          shadow with it — a halo left behind where the letters used to be is
          the one thing that would give the composite away. ── */}
      <group position={[offset?.x ?? 0, offset?.y ?? 0, 0]}>

      {/* ── The glow the wall actually carries ── */}
      {wallGlowOn && (
        <Suspense fallback={null}>
          <SignShapes source={source}>{(lines, unitHeight) => (
          <HaloGlow
            lines={lines}
            unitHeight={unitHeight}
            // The aura is light that got out of the sign, so it is the colour
            // it got out in: through a red face it is red. A halo's light goes
            // backwards and never passes the face — there it is the LED's.
            color={shineColor}
            gain={glowGain}
            heightMm={debouncedHeight}
            reachMm={HALO_REACH_MM}
            y={0.08}
            z={wallZ + HALO_GLOW_WALL_OFFSET}
          />
          )}</SignShapes>
        </Suspense>
      )}

      {/* ── Sign geometry — mounted flat on the wall; the viewer can drag
          within a limited arc (OrbitControls below). A projecting sign hangs
          at right angles to the wall on its bracket instead. ── */}
      <group position={blade ? [0, 0, wallZ] : [0, 0, 0]} rotation={[0, assemblyYaw, 0]}>
      {blade && <BladeBracket signHeight={signH} reach={bladeReach} color={returnColor} sign={bladeSign} />}
      <group
        ref={bladeSign}
        position={blade ? [0, 0, bladeReach + signW / 2] : [0, 0, 0]}
        rotation={[0, blade ? Math.PI / 2 : 0, 0]}
      >
      <Center position={[0, blade ? 0 : 0.08, 0]}>
        <group rotation={[VIEW_TILT, 0, 0]}>
          {/* Own Suspense boundary — switching fonts only hides the letters
              while their TTF loads, never the wall/lights/HDRI. */}
          <Suspense fallback={null}>
            {neon && logo ? (
              <NeonSign
                plate={logo}
                lines={neon.lines}
                heightMm={debouncedHeight}
                color={neonColor}
                glow={neonGlow}
                shade={isNight ? 0.07 : 0.24}
                onBounds={setSignBounds}
              />
            ) : (
            <SignShapes source={source}>{(lines, unitHeight) => (
            <MaybeFaceArtwork url={logo ? logoFace : null} aspect={logo?.aspect ?? 1} box={logoFaceBox}>{(faceMap) => (
            <LetterGeometryHost
              lines={lines}
              faceMap={faceMap}
              doubleFace={blade && bladeSides === 2}
              unitHeight={unitHeight}
              heightMm={debouncedHeight}
              worldDepth={worldDepth}
              material={material}
              matOpt={matOpt}
              baseColor={returnColor}
              glowColor={materialGlow}
              ls={ls}
              isIlluminated={isIlluminated}
              faceColor={faceColor}
              faceKind={faceKind}
              fallbackTriple={fallbackTriple}
              onFailedGlyphs={onFailedGlyphs}
              onBounds={setSignBounds}
            />
            )}</MaybeFaceArtwork>
            )}</SignShapes>
            )}
          </Suspense>
        </group>
      </Center>
      </group>
      </group>

      </group>

      </group>{/* the world */}

      {/* ── Image-based lighting — own Suspense so the HDRI fetch doesn't block text ── */}
      <Suspense fallback={null}>
        <Environment
          files={ENV_HDR_PATH}
          background={false}
          environmentIntensity={mix(ENV_INTENSITY, ENV_INTENSITY_DEEP_NIGHT)}
        />
      </Suspense>

      {/* Drag to look around the sign — locked to a tasteful arc, no zoom/pan.
          On a photo the buttons split: the left one moves what the picker says
          (the sign, or the photo behind it), the right one still turns the view
          exactly as it does on a painted wall. Same on touch — one finger
          moves, two fingers turn — so nothing is out of reach on a phone. */}
      <FramingRig distance={viewDistance} />
      <ViewCone wallYaw={worldYaw} />
      <ZoomCrop view={zoom} />

      <OrbitControls
        makeDefault
        mouseButtons={orbitMouseButtons}
        touches={orbitTouches}
        target={CAMERA_TARGET}
        enableZoom={false}
        enablePan={false}
        enableDamping
        dampingFactor={0.08}
        minPolarAngle={Math.PI / 2 - ORBIT_UP}
        maxPolarAngle={Math.PI / 2 + ORBIT_DOWN}
        minAzimuthAngle={-ORBIT_AZIMUTH}
        maxAzimuthAngle={ORBIT_AZIMUTH}
      />

      {onOffsetChange && (
        <SignPlacement
          offset={offset ?? { x: 0, y: 0 }}
          onOffsetChange={onOffsetChange}
          photoOffset={photoOffset ?? { x: 0, y: 0 }}
          onPhotoOffsetChange={onPhotoOffsetChange}
          target={dragTarget}
          photoSize={photoSize}
        />
      )}
    </>
  );
}
