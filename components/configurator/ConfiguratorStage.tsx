"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowDown, Plus, RotateCcw, Upload } from "lucide-react";
import EyebrowPill from "@/components/ui/EyebrowPill";
import { TooltipProvider, useTip } from "@/components/ui/Tooltip";
import WallPicker from "@/components/configurator/WallPicker";
import { DEFAULT_WALL, MAX_BACKGROUND_BYTES, type Wall } from "@/lib/walls";
import { MAX_LINES } from "@/lib/sign-text";
import { useT } from "@/lib/i18n/client";
import type { ColorOption, Config, MaterialGroupId, VariantId } from "@/lib/types";
import { useSharedConfig } from "@/lib/config-context";
import { useCart } from "@/lib/cart-context";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { calculatePrice, priceBreakdown, isMinimumPrice, MIN_PRICE_GROSS } from "@/lib/pricing";
import { formatEur, netFromGross, VAT_RATE, formatAmount } from "@/lib/vat";
import {
  CATALOGUE_FONTS,
  MATERIAL_GROUPS,
  VARIANTS,
  DEFAULT_LIGHT_COLOR,
  DEFAULT_MATERIAL,
  fontById,
  materialById,
  variantById,
  variantOf,
  variantFields,
  buildsFor,
  autoBuild,
  groupHeightRange,
  LIGHT_BOX_GROUP,
  LIGHT_BOX_VARIANTS,
  lightBoxMaxHeightMm,
  buildForFont,
  hasSeparateFace,
  faceColorOptionsFor,
  bodyColorOptionsFor,
  faceColorOf,
  faceKindFor,
  clampFaceColor,
  clampBodyColor,
  clampLightColor,
  colorLabel,
  depthMmFor,
  clampHeight,
  normalizeConfig,
} from "@/lib/options";
import { useSignSize, formatSignSize, formatArea } from "@/lib/useSignSize";
import { usePriceAccess, PRICE_PLACEHOLDER } from "@/lib/price-access";
import { registerSnapshotter, capturePreview } from "@/lib/sign-preview";
import VerifyCodeForm from "@/components/auth/VerifyCodeForm";
import LogoConsultationForm from "@/components/configurator/LogoConsultationForm";
import {
  LOGO_ACCEPT,
  LOGO_HINT,
  LOGO_RULE_TEXT,
  MAX_LOGO_BYTES,
  isLogoFile,
  logoSignSize,
  circleOutline,
  outlineBounds,
  plateCircleRadius,
  reframe,
  roundedRectOutline,
  BLADE_FORM_LABEL,
  LOGO_SHAPE_LABEL,
  PLATE_MARGIN,
  type BladeForm,
  type BladeSides,
  type LogoAsset,
  type LogoOutline,
  type LogoShape,
  type LogoVersion,
} from "@/lib/logo";
import type { DragTarget, ZoomView } from "@/components/three/LetterScene";

/** The whole framed view — kept here too, so the page does not import the 3D chunk. */
const FULL_VIEW: ZoomView = { x: 0, y: 0, s: 1 };

// 3D preview needs WebGL — never render it on the server. Suspense shows a
// skeleton until the chunk loads; the scene itself renders instantly on top
// since Config already ships with non-empty defaults (text/font/material).
/** Where the night slider starts — kept in step with LetterScene's DEFAULT_NIGHT_LEVEL. */
const DEFAULT_NIGHT_PCT = 70;

const LetterScene = dynamic(() => import("@/components/three/LetterScene"), {
  ssr: false,
  loading: () => <LetterSceneSkeleton />,
});

// ─────────────────────────────────────────────────────────────────────────────
//
// Five steps, in the order the shop asked for:
//
//   1  Text        — what the sign says, and the font right under it;
//   2  Rozmer      — the height of the letters, typed in (the build fixes the thickness);
//   3  Svietenie   — Svetelné spredu / Svetelné zozadu / Nesvetelné;
//   4  Prevedenie  — Hliník / Plast / Plexi, and the build within it;
//   5  Farby       — the face (čelo) and the body (telo) of the letter.
//
// Everything a customer picks is a small tile — a colour is a dot, a font is
// the first letter of their own text set in that font — and the full name
// comes up on hover (components/ui/Tooltip.tsx). The chosen option's name is
// also written beside each step, which is what a phone, with no hover, reads.
//
// The later steps decide what the earlier ones can be: a build is made only
// in some fonts, heights and colours. Choosing one never leaves the sign in a
// state nobody makes — whatever has to move to fit, moves, and the step says
// what it changed (see `apply`).
// ─────────────────────────────────────────────────────────────────────────────

// Two lines, and no more: a third Enter does nothing rather than quietly
// dropping the row when the sign is built (letterGeometry.ts splitLines).
const MAX_TEXT_LENGTH = 40;

function limitLines(value: string): string {
  const lines = value.split("\n");
  return lines.length <= MAX_LINES ? value : lines.slice(0, MAX_LINES).join("\n");
}

/**
 * The sign the configurator opens on — and, but for the text, goes back to
 * with "Pôvodné nastavenia":
 * plain black "Váš text", a blank, legible canvas visible the instant the page
 * loads. The customer turns the light on themselves.
 */
function initialConfig(sampleText: string): Config {
  return {
    text:       sampleText,
    font:       CATALOGUE_FONTS[0],
    material:   DEFAULT_MATERIAL,
    signType:   "plain",
    lightMode:  "front",
    // Inert while the sign is unlit; used once a lit variant is chosen.
    lightColor: DEFAULT_LIGHT_COLOR,
    bodyColor:  "#0a0a0a",
    // Millimetres, and inside what 3D tlač s plexi is made in (120–699 mm).
    height:     300,
    rotation:   0, // sign no longer rotates — kept for the Config shape / pricing
  };
}

/** Lets go of every object URL a logo holds — the file and its face pictures. */
function releaseLogo(logo: LogoAsset | null): void {
  if (!logo) return;
  URL.revokeObjectURL(logo.url);
  for (const v of [logo.cut, logo.box, logo.plate]) if (v?.faceUrl) URL.revokeObjectURL(v.faceUrl);
}

/**
 * A projecting sign's panel for this logo: the plate round the logo, or a
 * circle or a rectangle round it — reframed so the ordered height is the
 * height of the whole sign, with the face picture's box to match.
 */
function bladeOutline(logo: LogoAsset, form: BladeForm, sides: BladeSides): LogoVersion | null {
  const plate = logo.plate;
  if (!plate) return null;
  const a = logo.cut?.outline.aspect ?? plate.outline.aspect;
  const base: LogoOutline =
    form === "circle" ? circleOutline(a / 2, 0.5, plateCircleRadius(a))
    : form === "rect" ? roundedRectOutline({ x0: -PLATE_MARGIN, y0: -PLATE_MARGIN, x1: a + PLATE_MARGIN, y1: 1 + PLATE_MARGIN }, PLATE_MARGIN * 0.8)
    // Double-sided, the panel has to take the logo the right way round on
    // both faces — the logo's shape and its mirror image together.
    : sides === 2 && plate.outlineBoth ? plate.outlineBoth
    : plate.outline;
  const framed = reframe(base, outlineBounds(base), plate.faceBox ? [plate.faceBox] : []);
  return { outline: framed.outline, faceUrl: plate.faceUrl, faceBox: framed.boxes[0] };
}

/** The width ÷ height of that panel — the light box limits are read off it. */
function bladeAspect(logo: LogoAsset, form: BladeForm, sides: BladeSides): number | null {
  return bladeOutline(logo, form, sides)?.outline.aspect ?? null;
}

/** The colours LED neon flex comes in. */
const NEON_COLORS: { value: string; label: string }[] = [
  { value: "#ffe3b8", label: "teplá biela" },
  { value: "#f4f8ff", label: "studená biela" },
  { value: "#ff2d3a", label: "červená" },
  { value: "#ff4fa8", label: "ružová" },
  { value: "#ff8a1f", label: "oranžová" },
  { value: "#ffe14a", label: "žltá" },
  { value: "#3dff6e", label: "zelená" },
  { value: "#2aa8ff", label: "modrá" },
  { value: "#a64dff", label: "fialová" },
];

function sameColor(a: string | undefined, b: string | undefined): boolean {
  return (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
}


// ─────────────────────────────────────────────────────────────────────────────

export default function ConfiguratorStage() {
  return (
    <TooltipProvider>
      <Configurator />
    </TooltipProvider>
  );
}

function Configurator() {
  const [manualMode, setManualMode] = useState<"day" | "night" | null>(null);
  // How dark the night preview is, 0–100 % — from dusk (the LEDs are on but
  // the wall is still lit) to a dark street where the sign is the only light.
  const [nightPct, setNightPct] = useState(DEFAULT_NIGHT_PCT);
  // Preview-only zoom, by the mouse wheel towards the cursor: the part of the
  // framed view shown (FULL_VIEW = the whole sign), down to a quarter of it.
  const [zoom, setZoom] = useState<ZoomView>(FULL_VIEW);
  const previewRef = useRef<HTMLDivElement | null>(null);
  const zoomRef = useRef(zoom);
  useEffect(() => { zoomRef.current = zoom; }, [zoom]);
  useEffect(() => {
    const el = previewRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const r = el.getBoundingClientRect();
      const u = (e.clientX - r.left) / r.width;
      const v = (e.clientY - r.top) / r.height;
      setZoom((z) => {
        const s = Math.min(1, Math.max(0.25, z.s * Math.exp(e.deltaY * 0.0015)));
        // Already whole and still scrolling out: that is the page scrolling.
        if (s === z.s) return z;
        // The point under the cursor stays where it is.
        const px = z.x + u * z.s;
        const py = z.y + v * z.s;
        return {
          s,
          x: Math.min(1 - s, Math.max(0, px - u * s)),
          y: Math.min(1 - s, Math.max(0, py - v * s)),
        };
      });
      // Only swallow the scroll while it zooms — at the whole view, scrolling
      // out moves the page as usual.
      if (!(e.deltaY > 0 && zoomRef.current.s >= 1)) e.preventDefault();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  // Preview-only: which wall the sign is shown against, and the customer's own
  // photo of it. Neither is part of Config — the wall is where they imagine
  // the sign, not something we make — so neither reaches the cart or an order.
  const [wall, setWall] = useState<Wall>(DEFAULT_WALL);
  const [background, setBackground] = useState<{ url: string; name: string } | null>(null);
  // Where the sign sits on the customer's photo, and how far the photo itself
  // has been pushed behind it. Preview-only, like the wall.
  const [signOffset, setSignOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [photoOffset, setPhotoOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragTarget, setDragTarget] = useState<DragTarget>("sign");
  const [backgroundError, setBackgroundError] = useState<string | null>(null);
  const { setConfig: publishConfig } = useSharedConfig();
  const {
    items: cartItems, remove: removeFromCart,
    add: addToCart, checkout, syncDraft,
    editingId, applyEdit, cancelEdit, pendingConfig, consumePending,
  } = useCart();
  // "Nové" asks once before it throws anything away.
  const [confirmNew, setConfirmNew] = useState(false);
  // Bumped by "Nové" to build the preview afresh — the view angle and the
  // wall picker's open tab go back to how the page opened.
  const [sceneKey, setSceneKey] = useState(0);

  const textInputRef = useRef<HTMLTextAreaElement | null>(null);
  const t = useT();

  // ── Logo mode ──────────────────────────────────────────────────────────────
  // A customer's own logo instead of a text. While there is one, everything
  // about the text — what it says, the font — is gone from the steps; the
  // size, the lighting, the build and the colours stay exactly as they are,
  // and they now shape the logo. A logo is never paid for from here: its last
  // step is a request for a consultation (LogoConsultationForm).
  const [logo, setLogo] = useState<LogoAsset | null>(null);
  // Cut out on its own, or — for a logo on a coloured background — a light
  // box; and whether the face carries the logo's own artwork (a UV print) or
  // one colour from step 5.
  const [logoShape, setLogoShape] = useState<LogoShape>("cut");
  const [facePrint, setFacePrint] = useState(true);
  // A projecting sign: its shape, and printed and lit on one face or both.
  const [bladeForm, setBladeForm] = useState<BladeForm>("logo");
  const [bladeSides, setBladeSides] = useState<BladeSides>(2);
  // Neon plex: the colour of the neon flex.
  const [neonColor, setNeonColor] = useState<string>(NEON_COLORS[0].value);
  // A file being dragged over step 1.
  const [logoDrag, setLogoDrag] = useState(false);
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [consultOpen, setConsultOpen] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const consultRef = useRef<HTMLDivElement | null>(null);

  // The price is shown only to a signed-in customer whose e-mail is
  // confirmed (lib/price-access.ts); before that a blurred placeholder and
  // the next step — sign in, or confirm the e-mail.
  const priceAccess = usePriceAccess();
  const signedIn = priceAccess === "ok";

  const [config, setConfig] = useState<Config>(() => initialConfig(t("Váš text")));

  // Keep ShowcaseSection in sync with every config change
  useEffect(() => { publishConfig(config); }, [config, publishConfig]);

  // Lets the cart photograph this sign for the order (lib/sign-preview.ts).
  useEffect(() => {
    registerSnapshotter({ config, canvas: () => previewRef.current?.querySelector("canvas") ?? null });
    return () => registerSnapshotter(null);
  }, [config]);

  // ── Derived state ────────────────────────────────────────────────────────
  const currentMat = materialById(config.material);
  const variant = variantOf(config);
  const isIlluminated = config.signType === "illuminated";
  const currentFont = fontById(config.font);

  // Height is the only dimension chosen; the build turns it into a thickness.
  // The version of the logo being made, and whether its face is printed.
  // A projecting sign is the panel round the logo (lib/logo.ts plate) — in its
  // own shape, or a circle or a rectangle round the logo — reframed so the
  // ordered height is the height of the whole sign. A neon is the same panel
  // in clear acrylic, its tube along the logo's own lines.
  const bladeVersion = useMemo(() => (logo ? bladeOutline(logo, bladeForm, bladeSides) : null), [logo, bladeForm, bladeSides]);
  const neonVersion = useMemo<{ plate: LogoOutline; lines: LogoOutline } | null>(() => {
    const plate = logo?.plate;
    const cut = logo?.cut;
    if (!plate || !cut) return null;
    const frame = outlineBounds(plate.outline);
    return { plate: reframe(plate.outline, frame).outline, lines: reframe(cut.outline, frame).outline };
  }, [logo]);
  const neonMode = !!logo && logoShape === "neon" && !!neonVersion;
  const bladeMode = !!logo && logoShape === "blade" && !!bladeVersion;
  const logoVersion = useMemo<LogoVersion | null>(() => (logo
    ? bladeMode
      ? bladeVersion
      : neonMode && neonVersion
        ? { outline: neonVersion.plate, faceUrl: null }
        : (logoShape === "box" ? logo.box : logo.cut) ?? logo.cut ?? logo.box
    : null), [logo, bladeMode, bladeVersion, neonMode, neonVersion, logoShape]);
  // A projecting sign is priced and built like a light box: alurol with a
  // printed acrylic face.
  const lightBox = !!logo && (bladeMode || (logoVersion === logo.box && !!logo.box));
  // A light box is its own product in the price list (lib/options.ts
  // LIGHT_BOX_*): alurol with a plexi face, lit from the front or not at all,
  // at most 4 × 2 m. Only that is offered while the logo is made as one.
  const boxAspect = lightBox && logoVersion ? logoVersion.outline.aspect : null;
  const variantChoices = neonMode
    ? VARIANTS.filter((v) => v.id === "front")
    : lightBox ? VARIANTS.filter((v) => LIGHT_BOX_VARIANTS.includes(v.id)) : VARIANTS;
  const groupsMade = MATERIAL_GROUPS.filter((g) =>
    lightBox ? g.id === LIGHT_BOX_GROUP : buildsFor(variant, g.id).length > 0);
  const printedFace = !!logoVersion?.faceUrl && facePrint;

  // How the logo is made, in words — for the consultation request.
  const logoMake = !logo ? "" : bladeMode
    ? `${LOGO_SHAPE_LABEL.blade} — ${BLADE_FORM_LABEL[bladeForm]}, ${bladeSides === 2 ? "obojstranná" : "jednostranná"}`
    : neonMode
      ? `${LOGO_SHAPE_LABEL.neon} — farba ${NEON_COLORS.find((c) => c.value === neonColor)?.label ?? neonColor}`
      : LOGO_SHAPE_LABEL[lightBox ? "box" : "cut"];

  // The price list's rules that read the text read a logo as capitals.
  const ruleText = logo ? LOGO_RULE_TEXT : config.text;
  const groupRange = groupHeightRange(variant, currentMat.group, ruleText);
  const minHeight = groupRange.minMm;
  const maxHeight = boxAspect !== null
    ? Math.max(minHeight, Math.min(groupRange.maxMm, lightBoxMaxHeightMm(boxAspect)))
    : groupRange.maxMm;
  const depthMm = depthMmFor(config.material, config.height);

  // The letter every font dot is drawn with: the first one the customer typed.
  const previewChar = Array.from(config.text.trim())[0] ?? "A";

  // The customer's own Deň/Noc choice always wins; a halo letter defaults to
  // night, because its light is only visible on the wall in the dark.
  const autoMode: "day" | "night" = isIlluminated && config.lightMode === "back" ? "night" : "day";
  const previewMode: "day" | "night" = manualMode ?? autoMode;
  const isNight = previewMode === "night";
  const litColor = config.lightColor;

  // Face and wall colours (hárok "farby"): a front-lit face is translucent,
  // everything else can be any colour; 30 mm plexi is one colour throughout.
  const separateFace = hasSeparateFace(config.material);
  const faceColors = faceColorOptionsFor(config.material, config.signType, config.lightMode);
  const bodyColors = bodyColorOptionsFor(config.material, config.signType, config.lightMode);
  const currentFaceColor = faceColorOf(config);
  const faceGlows = isIlluminated && config.lightMode === "front"
    && faceKindFor(config.material, config.signType, config.lightMode) === "acrylic";

  // How big the sign comes out — and it is not a nicety: the price list bills
  // by the square metre of the letters, so this IS the quote's basis.
  // A logo is measured once, when it is traced (lib/logo-trace.ts); only its
  // height changes after that.
  const textSize = useSignSize(logo ? "" : config.text, currentFont?.name ?? "", config.height);
  const signSize = useMemo(
    () => (logoVersion ? logoSignSize(logoVersion.outline, config.height) : textSize),
    [logoVersion, config.height, textSize],
  );
  const signSizeLabel = signSize ? formatSignSize(signSize) : null;
  const price = useMemo(() => calculatePrice(config, signSize, lightBox), [config, signSize, lightBox]);
  const breakdown = useMemo(() => priceBreakdown(config, signSize, lightBox), [config, signSize, lightBox]);
  // When the sign is so small that area × €/m² does not reach the minimum,
  // the minimum sets the price — and the breakdown has to say so.
  const atMinimum = useMemo(() => isMinimumPrice(config, signSize, lightBox), [config, signSize, lightBox]);

  // ── The sign goes in the cart by itself ────────────────────────────────────
  // From the first letter typed, and in step with every parameter clicked
  // after that. The cart is stored in the browser, so this is also what makes
  // a half-configured sign survive a refresh. Debounced, so typing does not
  // rewrite the cart per keystroke.
  const [touched, setTouched] = useState(false);

  // The sample sign speaks the visitor's language: switching language before
  // typing anything swaps "Váš text" for its translation.
  const sampleText = t("Váš text");
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (touched) return;
    setConfig((c) => (c.text === sampleText ? c : { ...c, text: sampleText }));
  }, [sampleText, touched]);
  /* eslint-enable react-hooks/set-state-in-effect */
  const draftConfig = useDebouncedValue(config, 500);
  const draftSize = useDebouncedValue(signSize, 500);
  useEffect(() => {
    if (!touched) return;
    // A logo is not a cart line — it is asked about, not bought. While one is
    // on screen the draft leaves the cart, and comes back with the text.
    syncDraft(logo ? { ...draftConfig, text: "" } : draftConfig, draftSize);
  }, [touched, draftConfig, draftSize, syncDraft, logo]);

  // ── Actions ──────────────────────────────────────────────────────────────

  function patch(update: Partial<Config>) {
    // First touch of the configurator. Until then there is nothing of the
    // customer's to keep — the page opens on a sample sign, and putting THAT
    // in the cart would show a visitor who has not done anything a basket
    // with one item in it.
    setTouched(true);
    setConfig((prev) => ({ ...prev, ...update }));
  }

  // A sign sent back from the cart ("Upraviť") arrives as pendingConfig. It is
  // loaded here rather than pushed from the cart, because the configurator
  // owns this state — and consuming it immediately means a later, unrelated
  // render cannot load the same sign a second time over newer edits.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!pendingConfig) return;
    // A sign saved under the old price list is moved onto the new one.
    setConfig(normalizeConfig(pendingConfig.config));
    // A cart line is always a text — back from a logo to it.
    setLogo((prev) => {
      releaseLogo(prev);
      return null;
    });
    setConsultOpen(false);
    consumePending();
    // Only when the customer asked for it ("Upraviť" in the cart). The same
    // hand-off also restores the half-configured sign after a refresh, and a
    // page that scrolls itself down on every load would be its own bug.
    if (pendingConfig.scroll) {
      document.getElementById("konfigurator")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [pendingConfig, consumePending]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Every change has to land on a combination the price list actually makes:
  // the variant decides the builds, and the build decides the fonts, heights
  // and colours. One helper settles the whole set at once instead of each
  // control clamping the others behind the scenes.
  function reconcile(
    next: Partial<Config>,
    asLogo: boolean = !!logo,
    /** The light box's width ÷ height while the logo is made as one, else null. */
    box: number | null = boxAspect,
  ): Config {
    const merged: Config = { ...config, ...next };
    const text = asLogo ? LOGO_RULE_TEXT : merged.text;
    let v = variantOf(merged);
    if (box !== null && !LIGHT_BOX_VARIANTS.includes(v)) v = "front";
    const { signType, lightMode } = variantFields(v);

    // The group is the customer's choice; the build within it follows from
    // the text and the height (lib/options.ts autoBuild). A light box is
    // always alurol.
    const wanted = box !== null ? LIGHT_BOX_GROUP : materialById(merged.material).group;
    const group = buildsFor(v, wanted).length > 0
      ? wanted
      : (MATERIAL_GROUPS.find((g) => buildsFor(v, g.id).length > 0)?.id ?? wanted);
    const range = groupHeightRange(v, group, text);
    const maxMm = box !== null
      ? Math.max(range.minMm, Math.min(range.maxMm, lightBoxMaxHeightMm(box)))
      : range.maxMm;
    const height = Math.min(maxMm, Math.max(range.minMm, merged.height));
    const material = autoBuild(v, group, text, height) ?? merged.material;
    const fonts = materialById(material).fonts;
    const font = fonts.includes(merged.font) ? merged.font : fonts[0];

    return {
      ...merged,
      signType,
      lightMode,
      material,
      font,
      height: clampHeight(material, height),
      lightColor: clampLightColor(merged.lightColor),
      bodyColor: clampBodyColor(material, signType, lightMode, merged.bodyColor),
      faceColor: hasSeparateFace(material)
        ? clampFaceColor(material, signType, lightMode, merged.faceColor ?? merged.bodyColor)
        : merged.faceColor,
    };
  }

  /**
   * Applies a change; whatever else has to move for the sign to still be one
   * we make moves with it (reconcile), and the steps show the new values.
   */
  function apply(update: Partial<Config>) {
    patch(reconcile(update));
  }

  function chooseVariant(v: VariantId) {
    // Picking a lit sign shows it lit — the preview switches to night every
    // time. Deň stays one click away; a plain sign goes back to daylight.
    setManualMode(v === "plain" ? null : "night");
    apply(variantFields(v));
  }

  function chooseGroup(group: MaterialGroupId) {
    const first = buildsFor(variant, group)[0];
    if (first) apply({ material: first.id });
  }

  function chooseFont(fontId: string) {
    if (currentMat.fonts.includes(fontId)) {
      patch({ font: fontId });
      return;
    }
    // Not made in this build — move to one that is, in the same variant.
    const build = buildForFont(variant, config.material, fontId);
    if (build) apply({ font: fontId, material: build });
  }

  function handleTextKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== "Enter") return;
    // A newline is a real character here, not a submit — but only the first
    // one. Past two lines the key does nothing, so the field always shows
    // exactly what will be made.
    if (config.text.split("\n").length >= MAX_LINES) e.preventDefault();
  }

  // "Ďalší nápis": bank the sign that is on screen and clear the text so the
  // next one can be typed straight away. Everything else stays — a second
  // sign for the same shopfront is usually the same build with other words.
  function startAnotherSign() {
    void capturePreview(config);
    addToCart(config, { open: false, size: signSize });
    patch({ text: "" });
    textInputRef.current?.focus();
  }

  /** Turns the customer's file into a logo sign — or says why it cannot. */
  async function handleLogo(file: File) {
    if (!isLogoFile(file.name)) {
      setLogoError(t("Logo nahrajte ako {formats}. CDR alebo EPS nám pošlite cez kontaktný formulár.", { formats: t(LOGO_HINT.split(" — ")[0]) }));
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      setLogoError(t("Súbor je príliš veľký — najviac {size} MB.", { size: Math.round(MAX_LOGO_BYTES / 1024 / 1024) }));
      return;
    }
    setLogoError(null);
    setLogoBusy(true);
    try {
      const { traceLogo } = await import("@/lib/logo-trace");
      const traced = await traceLogo(file);
      const version = (v: typeof traced.cut): LogoVersion | null =>
        v ? { outline: v.outline, faceUrl: v.face ? URL.createObjectURL(v.face) : null, faceBox: v.faceBox, outlineBoth: v.outlineBoth } : null;
      setLogo((prev) => {
        releaseLogo(prev);
        // A PDF has no picture an <img> can show — its drawn page stands in.
        const url = URL.createObjectURL(traced.rendered ?? file);
        return { file, url, cut: version(traced.cut), box: version(traced.box), plate: version(traced.plate) };
      });
      setLogoShape(traced.box ? "box" : "cut");
      setFacePrint(true);
      // A sign being edited from the cart stays as it was; the logo is a new one.
      if (editingId) cancelEdit();
      setConsultOpen(false);
      if (traced.box) {
        // A light box is a lit sign: shown lit through its printed face, at night.
        setManualMode("night");
        patch(reconcile(variantFields("front"), true, traced.box.outline.aspect));
      } else {
        patch(reconcile({}, true, null));
      }
    } catch (err) {
      console.error("[logo] spracovanie zlyhalo:", err);
      setLogoError(
        // Our own messages say what is wrong with the file; anything else is
        // the browser's, and means nothing to a customer.
        err instanceof Error && err.name === "LogoTraceError"
          ? t(err.message)
          : t("Logo sa nepodarilo spracovať. Skúste ho prosím uložiť ako PNG alebo SVG."),
      );
    } finally {
      setLogoBusy(false);
      if (logoInputRef.current) logoInputRef.current.value = "";
    }
  }

  /** Back to a text sign — the text typed before is still there. */
  /**
   * "Pôvodné nastavenia": every setting back to how the configurator opens —
   * font, size, lighting, build and colours, daylight, the whole view. What
   * the customer brought stays: the text they typed, the logo they uploaded,
   * and the wall or photo they picture it on.
   */
  function resetSettings() {
    const start = initialConfig(t("Váš text"));
    setFacePrint(true);
    setLogoError(null);
    setManualMode(null);
    setNightPct(DEFAULT_NIGHT_PCT);
    setZoom(FULL_VIEW);
    // faceColor is spelled out: the start has none, and a merge would keep the old one.
    patch(reconcile({ ...start, faceColor: undefined, text: config.text.trim() ? config.text : start.text }));
  }

  /**
   * "Nové": the configurator exactly as the page opened it — the sample text
   * instead of the customer's, no logo, the default wall, no photo, the
   * default view. The sign that was being configured leaves the cart with it
   * (it was only ever the draft line); signs already put in the cart stay.
   */
  function startNew() {
    setConfirmNew(false);
    if (editingId) cancelEdit();
    const draft = cartItems.find((i) => i.draft);
    if (draft) removeFromCart(draft.id);
    setLogo((prev) => {
      releaseLogo(prev);
      return null;
    });
    setLogoShape("cut");
    setFacePrint(true);
    setLogoError(null);
    setLogoDrag(false);
    setConsultOpen(false);
    setManualMode(null);
    setNightPct(DEFAULT_NIGHT_PCT);
    setZoom(FULL_VIEW);
    setWall(DEFAULT_WALL);
    clearBackground();
    setDragTarget("sign");
    setConfig(initialConfig(t("Váš text")));
    // Untouched again: the sample sign is not something to keep in the cart.
    setTouched(false);
    setSceneKey((k) => k + 1);
    document.getElementById("konfigurator")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /** How the logo is made — see the options in step 1. */
  function chooseLogoShape(id: LogoShape) {
    if (!logo) return;
    setLogoShape(id);
    setConsultOpen(false);
    if (id === "blade") {
      // A projecting sign is a lit light box: shown lit, at night.
      setManualMode("night");
      setFacePrint(true);
      const aspect = bladeAspect(logo, bladeForm, bladeSides);
      patch(reconcile(variantFields("front"), true, aspect));
    } else if (id === "neon") {
      setManualMode("night");
      patch(reconcile(variantFields("front"), true, null));
    } else {
      const made = id === "box" ? logo.box : logo.cut;
      patch(reconcile({}, true, id === "box" && made ? made.outline.aspect : null));
    }
  }

  function chooseBladeForm(form: BladeForm) {
    setBladeForm(form);
    if (logo) patch(reconcile({}, true, bladeAspect(logo, form, bladeSides)));
  }

  function chooseBladeSides(sides: BladeSides) {
    setBladeSides(sides);
    if (logo) patch(reconcile({}, true, bladeAspect(logo, bladeForm, sides)));
  }

  function clearLogo() {
    setLogo((prev) => {
      releaseLogo(prev);
      return null;
    });
    setLogoError(null);
    setConsultOpen(false);
    patch(reconcile({}, false, null));
  }

  // Drag and drop onto step 1: only files count — dragging text around the
  // text field is still just editing it.
  const isFileDrag = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes("Files");
  const logoDropProps = {
    onDragOver: (e: React.DragEvent<HTMLElement>) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      if (!logoDrag) setLogoDrag(true);
    },
    onDragLeave: (e: React.DragEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setLogoDrag(false);
    },
    onDrop: (e: React.DragEvent<HTMLElement>) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      setLogoDrag(false);
      const file = e.dataTransfer.files[0];
      if (file) void handleLogo(file);
    },
  };

  function openConsultation() {
    setConsultOpen(true);
    requestAnimationFrame(() => consultRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }

  /** Sign back in the middle, photo back in its frame. */
  function recenterPreview() {
    setSignOffset({ x: 0, y: 0 });
    setPhotoOffset({ x: 0, y: 0 });
  }

  // The photo is read straight from the file into an object URL: it stays in
  // this browser, is never uploaded, and is released the moment it is replaced
  // or the page goes away.
  function clearBackground() {
    recenterPreview();
    setBackground((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
    setBackgroundError(null);
  }

  function handleBackground(file: File) {
    if (!file.type.startsWith("image/")) {
      setBackgroundError(t("Vyberte prosím obrázok (JPG, PNG alebo WEBP)."));
      return;
    }
    if (file.size > MAX_BACKGROUND_BYTES) {
      setBackgroundError(t("Obrázok je príliš veľký — maximum je {size} MB.", { size: Math.round(MAX_BACKGROUND_BYTES / 1024 / 1024) }));
      return;
    }
    setBackgroundError(null);
    recenterPreview();
    setBackground((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return { url: URL.createObjectURL(file), name: file.name };
    });
  }

  function chooseWall(next: Wall) {
    setWall(next);
    clearBackground();
  }

  const backgroundUrl = background?.url ?? null;
  useEffect(() => {
    return () => {
      if (backgroundUrl) URL.revokeObjectURL(backgroundUrl);
    };
  }, [backgroundUrl]);


  // ── Render ───────────────────────────────────────────────────────────────
  // One large rounded panel, split into a sticky 3D preview on the left and
  // the steps in the column beside it.

  return (
    // A little wider than the page's text column, so the preview and the steps
    // beside it fit the screen together.
    <div className="relative left-1/2 mt-14 w-[min(1560px,calc(100vw-2rem))] -translate-x-1/2">
      <div className="config-shell rounded-[32px] p-4 sm:p-6 md:p-7">

        {/* ── Panel header ───────────────────────────────────────────────── */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <EyebrowPill>{t("5 krokov")}</EyebrowPill>
            <h2
              className="section-heading mt-3 text-2xl md:text-3xl"
              style={{ color: "var(--color-foreground)" }}
            >
              {logo ? t("Nastav si logo") : t("Nastav si nápis")}
            </h2>
            <p
              className="mt-2 max-w-lg text-[14px] leading-6 tracking-[0.005em]"
              style={{ color: "var(--color-muted)" }}
            >
              {t("Náhľad aj cena sa menia okamžite. Celý názov voľby uvidíte po prejdení myšou.")}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={resetSettings}
              title={t("Vráti font, rozmer, svietenie, prevedenie aj farby do pôvodného nastavenia — váš text alebo logo zostane")}
              className="flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12.5px] font-bold transition hover:opacity-80"
              style={{ background: "var(--color-background)", border: "1px solid var(--color-border)", color: "var(--color-foreground-soft)" }}
            >
              <RotateCcw size={13} strokeWidth={2.4} />
              {t("Pôvodné nastavenia")}
            </button>

            {/* "Nové" throws the sign away — one click to ask, a second to do it. */}
            {confirmNew ? (
              <div
                role="group"
                aria-label={t("Začať nový nápis")}
                className="flex items-center gap-1.5 rounded-full py-1 pl-3.5 pr-1"
                style={{ background: "color-mix(in srgb, var(--accent) 12%, var(--color-background))", border: "1.5px solid var(--accent)" }}
              >
                <span className="text-[12.5px] font-bold" style={{ color: "var(--color-foreground)" }}>
                  {t("Zahodiť rozpracovaný nápis?")}
                </span>
                <button
                  type="button"
                  onClick={startNew}
                  className="rounded-full px-3 py-1 text-[12.5px] font-extrabold"
                  style={{ background: "var(--accent)", color: "var(--accent-foreground)" }}
                >
                  {t("Áno, nový")}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmNew(false)}
                  className="rounded-full px-3 py-1 text-[12.5px] font-bold"
                  style={{ color: "var(--color-foreground-soft)" }}
                >
                  {t("Nie")}
                </button>
              </div>
            ) : (
              <button
                type="button"
                // Nothing done yet: nothing to lose, so no question either.
                onClick={() => (touched || logo || background ? setConfirmNew(true) : startNew())}
                title={t("Úplne od začiatku: nový text, bez loga, pôvodná stena aj náhľad. Nápisy v košíku zostanú.")}
                className="flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12.5px] font-extrabold transition hover:opacity-85"
                style={{ background: "var(--color-foreground)", color: "var(--color-background)", border: "1px solid var(--color-foreground)" }}
              >
                <Plus size={13} strokeWidth={2.6} />
                {t("Nové")}
              </button>
            )}
          </div>
        </div>

        {/* ── Preview beside the settings ───────────────────────────────────
            The preview keeps the wider half of the configurator and, from lg
            up, stays pinned under the site header while the settings column
            to its right scrolls past it. Nothing here clips its overflow,
            which is what lets `sticky` work at all. ── */}
        <div className="space-y-4">
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(24rem,1fr)] lg:items-stretch">
        <div
          className="rounded-[26px] p-4 lg:sticky lg:top-20 lg:z-10"
          style={{ background: "var(--color-background)", border: "1px solid var(--color-border)" }}
        >
          <div className="mb-3 flex items-center justify-between gap-3">
            <p className="text-[14px] font-extrabold" style={{ color: "var(--color-foreground)" }}>
              {t("Náhľad")}
            </p>
            <div
              className="flex items-center rounded-full p-1 transition-opacity duration-300"
              style={{
                background: "var(--color-surface)",
                opacity: isIlluminated ? 1 : 0.35,
                pointerEvents: isIlluminated ? undefined : "none",
              }}
            >
              {(["day", "night"] as const).map((mode) => (
                <button
                  key={mode}
                  onClick={() => setManualMode(mode)}
                  className="rounded-full px-4 py-2 text-[13px] font-bold tracking-[0.01em] transition-all"
                  style={
                    previewMode === mode
                      ? { background: "var(--color-foreground)", color: "var(--color-background)" }
                      : { color: "var(--color-muted)" }
                  }
                >
                  {mode === "day" ? `☀ ${t("Deň")}` : `☾ ${t("Noc")}`}
                </button>
              ))}
            </div>
          </div>

          {isNight && isIlluminated && (
            <label className="mb-3 flex items-center gap-3 rounded-full px-3 py-1.5" style={{ background: "var(--color-surface)" }}>
              <span className="shrink-0 text-[12px] font-bold" style={{ color: "var(--color-muted)" }}>
                {t("Intenzita noci")}
              </span>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={nightPct}
                onChange={(e) => setNightPct(Number(e.target.value))}
                aria-label={t("Intenzita noci v percentách")}
                className="h-1.5 min-w-0 flex-1 cursor-pointer"
                style={{ accentColor: "var(--accent)" }}
              />
              <span
                className="w-10 shrink-0 text-right text-[12px] font-extrabold tabular-nums"
                style={{ color: "var(--color-foreground)" }}
              >
                {nightPct} %
              </span>
            </label>
          )}

          <div
            ref={previewRef}
            onDoubleClick={() => setZoom(FULL_VIEW)}
            className="relative h-105 w-full overflow-hidden rounded-[20px] transition-colors duration-500 lg:h-[clamp(18rem,calc(100vh_-_17rem),32rem)]"
            style={{
              background: isNight
                ? "radial-gradient(ellipse at 50% 38%, #1c1c22 0%, #0a0a0d 80%)"
                : "radial-gradient(ellipse at 50% 40%, var(--color-background) 0%, var(--color-surface-raised) 120%)",
            }}
          >
            {/* Only a halo letter lights the wall around it. A front-lit one
                shines forward, so nothing is painted behind it. */}
            {isNight && isIlluminated && config.lightMode === "back" && (
              <div
                className="pointer-events-none absolute inset-0"
                style={{ background: `radial-gradient(ellipse at 50% 44%, ${litColor}30 0%, transparent 65%)` }}
              />
            )}

            <LetterScene
              key={sceneKey}
              zoom={zoom}
              text={config.text}
              logo={logoVersion?.outline ?? null}
              logoFace={printedFace ? logoVersion?.faceUrl : null}
              logoFaceBox={logoVersion?.faceBox ?? null}
              mount={bladeMode ? "blade" : "wall"}
              bladeSides={bladeSides}
              neon={neonMode && neonVersion ? { lines: neonVersion.lines, color: neonColor } : null}
              font={config.font}
              lightColor={litColor}
              letterColor={config.bodyColor}
              // A printed face shows the artwork; the light behind it is white.
              faceColor={printedFace ? "#ffffff" : currentFaceColor}
              thickness={depthMm}
              material={config.material}
              signType={config.signType}
              lightMode={config.lightMode}
              height={config.height}
              previewMode={previewMode}
              nightLevel={nightPct / 100}
              wall={wall}
              backgroundUrl={backgroundUrl}
              offset={signOffset}
              photoOffset={photoOffset}
              onPhotoOffsetChange={backgroundUrl ? setPhotoOffset : undefined}
              dragTarget={dragTarget}
              // Dragging the sign into place is offered only with the
              // customer's own photo behind it — on a painted wall there is no
              // spot to put it on, and the drag would just take the orbit away.
              onOffsetChange={backgroundUrl ? setSignOffset : undefined}
            />

            {/* Zoomed in with the wheel: one click (or a double-click on the
                preview) brings the whole sign back. */}
            {zoom.s < 0.99 && (
              <button
                type="button"
                onClick={() => setZoom(FULL_VIEW)}
                className="absolute bottom-3 right-3 z-10 rounded-full px-3 py-1.5 text-[12px] font-bold shadow-md"
                style={{ background: "var(--color-background)", border: "1px solid var(--color-border)", color: "var(--color-foreground)" }}
              >
                {logo ? t("Celé logo") : t("Celý nápis")}
              </button>
            )}
          </div>

          {/* The wall the sign stands on: a paint colour, a surface, or the
              customer's own photo. */}
          <div className="mt-3">
          <WallPicker
            key={sceneKey}
            wall={wall}
            onWall={chooseWall}
            photoName={background?.name ?? null}
            photoUrl={backgroundUrl}
            onPhoto={handleBackground}
            onClearPhoto={clearBackground}
            dragTarget={dragTarget}
            onDragTarget={setDragTarget}
            moved={
              signOffset.x !== 0 || signOffset.y !== 0 ||
              photoOffset.x !== 0 || photoOffset.y !== 0
            }
            onRecenter={recenterPreview}
            error={backgroundError}
          />
          </div>
        </div>

        {/* ── The five steps ───────────────────────────────────────────────
            One column beside the preview. From lg up the steps are drawn
            compact (step-compact: tighter cards, tiles with the icon beside
            the word) so all five fit the screen at once, nothing to scroll —
            and the column stretches to the preview's height, the cards
            sharing the room, so both sides end on one line.
            Below lg they are an ordinary block under the preview. ── */}
        <div className="step-compact space-y-3 lg:flex lg:flex-col lg:gap-2.5 lg:space-y-0">
        <div className="space-y-3 lg:contents">

          {/* ── 1 · Text and font — the font is picked right under what is
              typed, and every dot shows the customer's own first letter. ── */}
          <StepCard
            step={1}
            title={logo
              ? bladeMode ? t("Logo — svetelná vystrčka")
                : neonMode ? t("Logo — neón plex")
                : lightBox ? t("Logo — svetelný box") : t("Logo")
              : t("Text a font")}
            aside={logo ? logo.file.name : currentFont?.name}
            drop={logoDropProps}
            dropping={logoDrag}
            dropLabel={logo ? t("Pustite sem nové logo") : t("Pustite sem svoje logo")}
          >
            {/* One file picker for both: uploading the first logo and swapping it. */}
            <input
              ref={logoInputRef}
              type="file"
              accept={LOGO_ACCEPT}
              className="sr-only"
              aria-label={t("Nahrať logo")}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleLogo(f); }}
            />
            {logo ? (
              <>
                <div className="flex items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL */}
                  <img
                    src={logo.url}
                    alt={t("Nahrané logo")}
                    className="h-16 w-24 shrink-0 rounded-xl object-contain p-1.5 lg:h-12 lg:w-20"
                    style={{
                      background: "repeating-conic-gradient(var(--color-surface) 0% 25%, var(--color-background) 0% 50%) 50% / 12px 12px",
                      border: "1px solid var(--color-border)",
                    }}
                  />
                  <div className="flex min-w-0 flex-1 flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => logoInputRef.current?.click()}
                      disabled={logoBusy}
                      className="rounded-xl px-3 py-2 text-[13px] font-bold disabled:opacity-50"
                      style={{ background: "var(--color-surface)", border: "1px solid var(--color-border)", color: "var(--color-foreground)" }}
                    >
                      {logoBusy ? t("Spracúvam logo…") : t("Vymeniť logo")}
                    </button>
                    <button
                      type="button"
                      onClick={clearLogo}
                      className="rounded-xl px-3 py-2 text-[13px] font-bold"
                      style={{ background: "var(--color-background)", border: "1px solid var(--color-border)", color: "var(--color-muted)" }}
                    >
                      {t("Späť na text")}
                    </button>
                  </div>
                </div>
                {/* How the logo is made: cut out on its own, a light box (a logo on
                    a coloured background), a projecting sign, or neon plex. */}
                <div role="radiogroup" aria-label={t("Ako vyrobiť logo")} className="mt-3 grid grid-cols-2 gap-2 lg:mt-2.5">
                  {([
                    ["cut", t("Len logo"), t("vyrezané, bez pozadia"), !!logo.cut],
                    ["box", t("Svetelný box"), t("celý obrázok aj s pozadím"), !!logo.box],
                    ["blade", t("Svetelná vystrčka"), t("kolmo na stenu, na konzole"), !!logo.plate],
                    ["neon", t("Neón plex"), t("LED neón na čírom plexi"), !!logo.plate && !!logo.cut],
                  ] as const).filter(([, , , ok]) => ok).map(([id, label, sub]) => (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={logoShape === id}
                      onClick={() => chooseLogoShape(id)}
                      className="rounded-xl px-3 py-2 text-left lg:py-1.5"
                      style={logoShape === id
                        ? { background: "color-mix(in srgb, var(--accent) 14%, var(--color-background))", border: "1.5px solid var(--accent)" }
                        : { background: "var(--color-surface)", border: "1.5px solid var(--color-border)" }}
                    >
                      <span className="block text-[13px] font-extrabold" style={{ color: "var(--color-foreground)" }}>{label}</span>
                      <span className="block text-[11.5px]" style={{ color: "var(--color-muted)" }}>{sub}</span>
                    </button>
                  ))}
                </div>

                {bladeMode && (
                  <div className="mt-2.5 space-y-2">
                    <ChipRow
                      label={t("Tvar")}
                      value={bladeForm}
                      onChange={(v) => chooseBladeForm(v as BladeForm)}
                      options={[
                        ["logo", t("Podľa loga")],
                        ["circle", t("Kruh")],
                        ["rect", t("Obdĺžnik")],
                      ]}
                    />
                    <ChipRow
                      label={t("Strany")}
                      value={String(bladeSides)}
                      onChange={(v) => chooseBladeSides(v === "1" ? 1 : 2)}
                      options={[
                        ["2", t("Obojstranná")],
                        ["1", t("Jednostranná")],
                      ]}
                    />
                  </div>
                )}

                {neonMode && (
                  <div className="mt-2.5">
                    <p className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--color-muted)" }}>
                      {t("Farba neónu")} — {t(NEON_COLORS.find((c) => c.value === neonColor)?.label ?? "")}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {NEON_COLORS.map((c) => (
                        <button
                          key={c.value}
                          type="button"
                          aria-label={t(c.label)}
                          aria-pressed={neonColor === c.value}
                          title={t(c.label)}
                          onClick={() => setNeonColor(c.value)}
                          className="h-7 w-7 rounded-full transition"
                          style={{
                            background: c.value,
                            boxShadow: neonColor === c.value
                              ? `0 0 0 2px var(--color-background), 0 0 0 4px var(--accent), 0 0 12px ${c.value}`
                              : `0 0 0 1px var(--color-border), 0 0 8px ${c.value}80`,
                          }}
                        />
                      ))}
                    </div>
                  </div>
                )}

                <Hint>
                  {bladeMode
                    ? t("Svetelná vystrčka: svetelný box kolmo na stenu, na konzole — logo vytlačené na čele, viditeľné z oboch strán ulice. Tvar a strany zvoľte vyššie.")
                    : neonMode
                      ? t("Neón plex: LED neón ohnutý podľa línií loga, na čírom plexiskle vyrezanom okolo neho. Cenu pripravíme v ponuke.")
                      : lightBox
                        ? t("Logo má farebné pozadie, preto ho vyrobíme ako svetelný box: celá plocha obrázka s potlačou čela, presvietená zvnútra.")
                        : t("Logo sa vyrobí ako jeden tvar — rozmer, svietenie, prevedenie aj farby nastavíte v ďalších krokoch.")}
                </Hint>
              </>
            ) : (
            <>
            <textarea
              ref={textInputRef}
              value={config.text}
              onChange={(e) => apply({ text: limitLines(e.target.value) })}
              onKeyDown={handleTextKeyDown}
              rows={config.text.includes("\n") ? 2 : 1}
              maxLength={MAX_TEXT_LENGTH}
              className="w-full resize-none rounded-2xl px-5 py-4 text-center text-xl font-extrabold leading-8 lg:py-2 tracking-[0.01em] outline-none transition-colors"
              style={{
                background: "var(--color-surface)",
                color: "var(--color-foreground)",
                border: "1px solid var(--color-border)",
                fontFamily: currentFont?.name,
              }}
              placeholder={t("Napíšte váš text… (Enter = druhý riadok)")}
              aria-label={t("Text na nápis")}
            />
            <div className="mt-3 lg:mt-2.5">
              <FontDots
                char={previewChar}
                value={config.font}
                availableIn={currentMat.fonts}
                onPick={chooseFont}
              />
            </div>
            {/* The way into logo mode — small, under the text it replaces. */}
            <button
              type="button"
              onClick={() => logoInputRef.current?.click()}
              disabled={logoBusy}
              className="mt-3 flex w-full items-center gap-3 rounded-2xl px-4 py-4 text-left transition hover:opacity-80 disabled:opacity-50 lg:mt-2.5 lg:py-3"
              style={{
                border: "2px dashed var(--color-border-strong)",
                background: "color-mix(in srgb, var(--accent) 5%, transparent)",
                color: "var(--color-foreground)",
              }}
            >
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{ background: "var(--accent)", color: "var(--accent-foreground)" }}
                aria-hidden="true"
              >
                <Upload size={18} strokeWidth={2.4} />
              </span>
              <span className="min-w-0">
                <span className="block text-[14px] font-extrabold">
                  {logoBusy ? t("Spracúvam logo…") : t("Máte logo? Nahrajte ho sem")}
                </span>
                <span className="block text-[12px] leading-4" style={{ color: "var(--color-muted)" }}>
                  {t("Kliknite alebo súbor pretiahnite — {formats}", { formats: t(LOGO_HINT.split(" — ")[0]) })}
                </span>
              </span>
            </button>
            </>
            )}
            {logoError && (
              <p role="alert" className="mt-2 text-[12.5px] leading-5 text-red-500">{logoError}</p>
            )}
          </StepCard>

          {/* ── 2 · Size ── */}
          <StepCard
            step={2}
            title={t("Rozmer")}
            aside={neonMode
              ? t("číre plexi 8 mm")
              : logo ? t("hrúbka {mm} mm", { mm: depthMm }) : t("hrúbka písma {mm} mm", { mm: depthMm })}
          >
            {/* The letter height is typed in — the only way to set it; the whole
                nápis, which has to fit the wall, is shown beside it. */}
            <div className="grid grid-cols-2 gap-2">
              <HeightInput
                label={logo ? t("Výška loga") : t("Výška písmen")}
                value={config.height}
                min={minHeight}
                max={maxHeight}
                onChange={(v) => apply({ height: v })}
              />
              <SizeReadout label={logo ? t("Celé logo") : t("Celý nápis")} value={signSizeLabel ?? "…"} />
            </div>
          </StepCard>
        </div>

        <div className="space-y-3 lg:contents">
          {/* ── 3 · Variant ── */}
          <StepCard
            step={3}
            title={t("Svietenie")}
          >
            <div
              role="radiogroup"
              aria-label={t("Svietenie")}
              className={`grid gap-2 ${variantChoices.length === 3 ? "grid-cols-3" : "grid-cols-2"}`}
            >
              {variantChoices.map((v) => (
                <OptionTile
                  key={v.id}
                  active={variant === v.id}
                  label={t(v.shortName)}
                  tip={t(v.name)}
                  tipSub={t(v.description)}
                  onClick={() => chooseVariant(v.id)}
                >
                  <VariantGlyph
                    variant={v.id}
                    char={previewChar}
                    fontFamily={currentFont?.name}
                    glowColor={litColor}
                  />
                </OptionTile>
              ))}
            </div>

            {/* Spelled out on a phone; on a wide screen the tile's hover says it. */}
            {isIlluminated && (
              <div className="lg:hidden"><Hint>
                {variant === "front"
                  ? t("Svieti bielym svetlom cez čelo — nápis svieti vo farbe čela.")
                  : t("Svieti bielym svetlom dozadu na stenu.")}
              </Hint></div>
            )}
          </StepCard>

          {/* A neon is its own build — acrylic and the flex's colour — so the
              catalogue's builds and colours do not apply to it. */}
          {!neonMode && (<>
          {/* ── 4 · Material ── */}
          <StepCard
            step={4}
            title={t("Prevedenie")}
            aside={t(currentMat.displayName)}
          >
            {/* Only what this variant is made in — Plexi is not shown at all
                for a halo sign, rather than shown and switched off. */}
            <div
              role="radiogroup"
              aria-label={t("Prevedenie")}
              className={`grid gap-2 ${groupsMade.length === 3 ? "grid-cols-3" : "grid-cols-2"}`}
            >
              {groupsMade.map((g) => {
                const builds = buildsFor(variant, g.id);
                return (
                  <OptionTile
                    key={g.id}
                    active={currentMat.group === g.id}
                    label={t(g.name)}
                    tip={t(g.name)}
                    tipSub={builds.map((b) => t(b.displayName)).join(" · ")}
                    onClick={() => chooseGroup(g.id)}
                  >
                    <GroupIcon group={g.id} />
                  </OptionTile>
                );
              })}
            </div>

          </StepCard>

          {/* ── 5 · Colours — last, once the build has decided which exist ── */}
          <StepCard
            step={5}
            title={t("Farby čela a tela")}
            corner={
              <FaceReturnSwatch
                face={currentFaceColor}
                faceImage={printedFace ? logoVersion?.faceUrl : null}
                edge={config.bodyColor}
                glow={faceGlows}
              />
            }
          >
            {/* Two rows of dots, čelo above telo, each on one line; the cube
                showing the two together sits in the card's corner. */}
            <div className="space-y-2.5">
              {/* A logo's face can carry its own artwork — printed — or one colour. */}
              {logoVersion?.faceUrl && (
                <div className="lg:flex lg:items-center lg:gap-3">
                  <p className="mb-1.5 text-[13px] leading-tight lg:mb-0 lg:w-[128px] lg:shrink-0 lg:truncate">
                    <strong style={{ color: "var(--color-foreground)" }}>{t("Potlač")}</strong>
                    <span className="font-semibold" style={{ color: "var(--color-muted)" }}>
                      {" "}— {printedFace ? t("z loga") : t("žiadna")}
                    </span>
                  </p>
                  <div role="radiogroup" aria-label={t("Potlač čela")} className="flex gap-1.5">
                    {([[true, t("Grafika z loga")], [false, t("Jednofarebné čelo")]] as const).map(([on, label]) => (
                      <button
                        key={label}
                        type="button"
                        role="radio"
                        aria-checked={facePrint === on}
                        onClick={() => setFacePrint(on)}
                        className="rounded-full px-3 py-1 text-[12.5px] font-bold"
                        style={facePrint === on
                          ? { background: "var(--color-foreground)", color: "var(--color-background)" }
                          : { background: "var(--color-surface)", color: "var(--color-foreground)", border: "1px solid var(--color-border)" }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {separateFace ? (
                <>
                  {!printedFace && (
                    <ColorRow
                      label={t("Čelo")}
                      hint={t("predná plocha písmena")}
                      options={faceColors}
                      value={currentFaceColor}
                      onPick={(c) => { patch({ faceColor: c.value }); }}
                    />
                  )}
                  <ColorRow
                    label={t("Telo")}
                    hint={t("bok písmena")}
                    options={bodyColors}
                    value={config.bodyColor}
                    onPick={(c) => { patch({ bodyColor: c.value }); }}
                  />
                </>
              ) : (
                <ColorRow
                  label={t("Farba")}
                  hint={t("celé písmeno, hrany svietia bielo")}
                  options={bodyColors}
                  value={config.bodyColor}
                  onPick={(c) => { patch({ bodyColor: c.value }); }}
                />
              )}
            </div>
            {printedFace ? (
              <Hint>
                {variant === "front"
                  ? t("Čelo je potlačené grafikou z vášho loga a v noci presvieti v jej farbách.")
                  : t("Čelo je potlačené grafikou z vášho loga.")}
              </Hint>
            ) : (variant === "front" || !separateFace) && (
              <Hint>
                {separateFace
                  ? t("Pri svietení spredu svieti čelo vo svojej farbe.")
                  : t("30 mm plexi: čelo svieti vo zvolenej farbe, hrany písmena svietia bielo.")}
              </Hint>
            )}
          </StepCard>
          </>)}

        </div>
        </div>{/* settings column */}
        </div>{/* preview + settings */}

        {/* ── Price ───────────────────────────────────────────────────────── */}
        <div className="price-card mt-4 rounded-[28px] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold" style={{ color: "var(--color-muted)" }}>
                {logo ? t("Orientačná cena s DPH") : t("Cena s DPH")}
              </div>
              {neonMode ? (
                <div className="mt-1 max-w-md">
                  <div className="text-2xl font-extrabold tracking-tight" style={{ color: "var(--color-foreground)" }}>
                    {t("Cenu pripravíme v ponuke")}
                  </div>
                  <div className="mt-1 text-xs" style={{ color: "var(--color-muted-light)" }}>
                    {t("Neón plex naceníme podľa dĺžky neónu a veľkosti plexi — pošlite nám žiadosť o konzultáciu.")}
                  </div>
                </div>
              ) : signedIn ? (
                <>
                  <div
                    className="mt-1 text-4xl font-extrabold tracking-tight"
                    style={{ color: "var(--color-foreground)" }}
                  >
                    {formatEur(price)}
                  </div>
                  <div className="mt-1 text-xs" style={{ color: "var(--color-muted-light)" }}>
                    {logo
                      ? t("Presnú cenu loga potvrdíme po konzultácii — teraz nič neplatíte.")
                      : atMinimum
                        ? t("Minimálna cena za nápis je {min} € s DPH.", { min: MIN_PRICE_GROSS })
                        : t("Cena je vrátane DPH. Doprava sa pripočíta v košíku.")}
                  </div>
                </>
              ) : (
                // Not the real price under the blur — a placeholder, so it
                // cannot be read out of the page either.
                <div className="mt-1 flex flex-wrap items-center gap-4">
                  <div
                    aria-hidden="true"
                    className="select-none text-4xl font-extrabold tracking-tight blur-[9px]"
                    style={{ color: "var(--color-foreground)" }}
                  >
                    {PRICE_PLACEHOLDER}
                  </div>
                  {priceAccess === "unverified" && (
                    <div className="max-w-md">
                      <p className="text-sm font-bold" style={{ color: "var(--color-foreground)" }}>
                        {t("Cenu uvidíte po overení e-mailu.")}
                      </p>
                      <p className="mt-0.5 mb-2 text-xs" style={{ color: "var(--color-muted)" }}>
                        {t("Zadajte 6-miestny kód z e-mailu, ktorý sme vám poslali po registrácii.")}
                      </p>
                      <VerifyCodeForm compact />
                    </div>
                  )}
                  {priceAccess === "anon" && (
                    <div>
                      {/* New visitors first: signing up is an e-mail, a password
                          and a code — then the price shows. */}
                      <a
                        href="/registracia?spat=%2F%23konfigurator"
                        className="inline-block rounded-full px-4 py-2 text-sm font-extrabold"
                        style={{ background: "var(--accent)", color: "var(--accent-foreground)" }}
                      >
                        {t("Zaregistrujte sa a zobrazte cenu")}
                      </a>
                      <p className="mt-1 text-xs" style={{ color: "var(--color-muted)" }}>
                        {t("Stačí e-mail a heslo — zaberie to minútu. Už máte účet?")}{" "}
                        <a href="/prihlasenie?spat=%2F%23konfigurator" className="font-semibold underline">
                          {t("Prihláste sa")}
                        </a>
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>

          </div>

          {/* VAT split and technical details — folded away: everything in
              them is chosen in the steps above, this is the paperwork. */}
          {signedIn && (
          <details className="price-details mt-4">
            <summary
              className="cursor-pointer select-none rounded-2xl px-4 py-3 text-[13px] font-bold"
              style={{ background: "var(--color-surface)", border: "1px solid var(--color-border)", color: "var(--color-foreground)" }}
            >
              {t("Rozpis ceny a technické detaily")}
            </summary>
          <div
            className="mt-3 rounded-well p-4"
            style={{ background: "var(--color-surface)", border: "1px solid var(--color-border)" }}
          >
            <div className="mb-3 text-xs font-bold tracking-wide" style={{ color: "var(--color-muted)" }}>
              {t("Rozpis DPH")}
            </div>
            <div className="space-y-2">
              {/* Whole euros, like the price itself — the VAT is what is left
                  of it, so the two lines always add up to the price exactly. */}
              <PriceLine label={t("Základ bez DPH")} value={formatEur(Math.round(netFromGross(price)))} />
              <PriceLine label={t("DPH {rate} %", { rate: Math.round(VAT_RATE * 100) })} value={formatEur(price - Math.round(netFromGross(price)))} />
              <div className="my-1 border-t" style={{ borderColor: "var(--color-border)" }} />
              <PriceLine label={t("Cena s DPH")} value={formatEur(price)} bold />
            </div>
          </div>

          {/* Technical details */}
          <div
            className="mt-3 rounded-well p-4"
            style={{ background: "var(--color-surface)", border: "1px solid var(--color-border)" }}
          >
            <div className="mb-3 text-xs font-bold tracking-wide" style={{ color: "var(--color-muted)" }}>
              {t("Technické detaily")}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <TechLine label={t("Variant")} value={t(variantById(variant).name)} />
              <TechLine label={t("Materiál")} value={t(currentMat.displayName)} />
              {logo
                ? <TechLine label={lightBox ? t("Svetelný box") : t("Logo")} value={logo.file.name} />
                : <TechLine label={t("Písmo")} value={currentFont?.name ?? "—"} />}
              <TechLine label={logo ? t("Výška loga") : t("Výška písmen")} value={`${config.height} mm`} />
              <TechLine label={t("Hrúbka")} value={`${depthMm} mm`} />
              {/* The size that has to fit the wall: the whole inscription,
                  spaces and all. It is what the customer measures the façade
                  by — but it is NOT what the quote is worked out from. */}
              <TechLine label={logo ? t("Celkový rozmer loga") : t("Celkový rozmer nápisu")} value={signSizeLabel ?? "—"} />
              <TechLine
                label={breakdown.volumeCm3 !== null ? t("Objem materiálu") : logo ? t("Účtovaná plocha častí loga") : t("Účtovaná plocha písmen")}
                value={
                  breakdown.volumeCm3 !== null
                    ? `${Math.round(breakdown.volumeCm3)} cm³`
                    : formatArea(breakdown.areaM2)
                }
              />
              <TechLine
                label={t("Jednotková cena")}
                // Whole euros per m²; per cm³ (solid print, 0,07 €) the cents ARE the price.
                value={`${formatAmount(breakdown.unit >= 1 ? Math.round(breakdown.unit) : breakdown.unit)} ${breakdown.unitLabel}`}
              />
              <TechLine
                label={separateFace ? t("Čelo / telo") : t("Farba")}
                value={separateFace
                  ? `${printedFace ? t("potlač z loga") : t(colorLabel(currentFaceColor))} / ${t(colorLabel(config.bodyColor))}`
                  : `${t(colorLabel(config.bodyColor))}${printedFace ? t(", čelo s potlačou") : ""}`}
              />
            </div>
          </div>
          </details>
          )}

          {/* Actions — two modes. Normally: put this sign in the cart, start
              another one, or go and order. While a sign from the cart is open
              for changes: save it back under the same line, or leave it as it
              was. ── */}
          <div className="mt-4 flex w-full flex-col gap-2 sm:flex-row sm:justify-end">
            {logo ? (
              // A logo's last step: a consultation, never a payment.
              <>
                <button
                  onClick={clearLogo}
                  className="btn-press w-full rounded-2xl px-6 py-4 text-sm font-bold sm:w-auto"
                  style={{
                    background: "var(--color-background)",
                    color: "var(--color-foreground)",
                    border: "2px solid var(--color-foreground)",
                  }}
                >
                  {t("Späť na text")}
                </button>
                <button
                  onClick={openConsultation}
                  className="btn-press w-full rounded-2xl px-12 py-4 text-base font-black tracking-wide shadow-[0_10px_24px_-10px_rgba(255,174,0,.9)] sm:w-auto"
                  style={{ background: "var(--accent)", color: "var(--accent-foreground)", border: "2px solid var(--accent)" }}
                >
                  {t("Objednať konzultáciu k logu")}
                </button>
              </>
            ) : editingId ? (
              <>
                <button
                  onClick={cancelEdit}
                  className="btn-press w-full rounded-2xl px-6 py-4 text-sm font-bold sm:w-auto"
                  style={{
                    background: "var(--color-background)",
                    color: "var(--color-foreground)",
                    border: "2px solid var(--color-foreground)",
                  }}
                >
                  {t("Zrušiť úpravu")}
                </button>
                <button
                  onClick={() => { void capturePreview(config); applyEdit(config, signSize); }}
                  className="btn-press w-full rounded-2xl px-12 py-4 text-base font-black tracking-wide shadow-[0_10px_24px_-10px_rgba(255,174,0,.9)] sm:w-auto"
                  style={{ background: "var(--accent)", color: "var(--accent-foreground)", border: "2px solid var(--accent)" }}
                >
                  {t("Uložiť do košíka")}
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={startAnotherSign}
                  className="btn-press flex w-full items-center justify-center gap-2 rounded-2xl px-6 py-4 text-sm font-bold sm:w-auto"
                  style={{
                    background: "var(--color-background)",
                    color: "var(--color-foreground)",
                    border: "2px solid var(--color-foreground)",
                  }}
                >
                  <Plus size={15} strokeWidth={2.5} />
                  {t("Ďalší nápis")}
                </button>

                <button
                  onClick={() => { void capturePreview(config); addToCart(config, { size: signSize }); }}
                  className="btn-press w-full rounded-2xl px-6 py-4 text-sm font-bold sm:w-auto"
                  style={{
                    background: "var(--color-background)",
                    color: "var(--color-foreground)",
                    border: "2px solid var(--color-foreground)",
                  }}
                >
                  {t("Pridať do košíka")}
                </button>

                {/* Objednať opens the cart rather than a checkout of its own: the
                    order is always placed from there, so a customer who configured
                    two signs does not lose one of them by ordering the other. */}
                <button
                  onClick={() => { void capturePreview(config); checkout(config, signSize); }}
                  className="btn-press w-full rounded-2xl px-12 py-4 text-base font-black tracking-wide shadow-[0_10px_24px_-10px_rgba(255,174,0,.9)] sm:w-auto"
                  style={{ background: "var(--accent)", color: "var(--accent-foreground)", border: "2px solid var(--accent)" }}
                >
                  {t("Objednať")}
                </button>
              </>
            )}
          </div>

          {logo && consultOpen && signSize && (
            <div
              ref={consultRef}
              className="mt-4 rounded-[22px] p-4 sm:p-5"
              style={{ background: "var(--color-surface)", border: "1px solid var(--color-border)" }}
            >
              <p className="text-[15px] font-extrabold" style={{ color: "var(--color-foreground)" }}>
                {t("Konzultácia k logu")}
              </p>
              <p className="mt-1 mb-4 text-[13px] leading-5" style={{ color: "var(--color-muted)" }}>
                {t("Každé logo je iné — pozrieme sa na detaily, hrúbky čiar aj svietenie a pošleme vám cenovú ponuku. Kontakt nám nechajte tu.")}
              </p>
              <LogoConsultationForm
                logo={logo.file}
                config={config}
                size={signSize}
                lightBox={lightBox}
                facePrint={printedFace}
                make={logoMake}
              />
            </div>
          )}
        </div>

      </div>
      </div>

      {/* ── Closing line — same text + font as the hero heading above, so the
          page opens and closes on the same line ────────────────────────── */}
      <p
        className="main-heading mt-10 text-center text-lg md:text-xl"
        style={{ color: "var(--color-primary)" }}
      >
        {t("Poď si s nami vytvoriť tvoj svetelný text")}
      </p>

      {/* ── Arrow to the most relevant realization ──────────────────────── */}
      <a
        href="#realizacie"
        className="mt-6 flex flex-col items-center gap-1.5 text-center transition hover:opacity-70"
      >
        <span className="text-[12px] font-medium tracking-wide" style={{ color: "var(--color-muted)" }}>
          {t("Pozri si realizáciu, ktorá sa najviac podobá tvojmu výberu")}
        </span>
        <ArrowDown size={16} className="animate-bounce" style={{ color: "var(--accent)" }} />
      </a>

    </div>
  );
}

// ── Layout pieces ─────────────────────────────────────────────────────────────

/**
 * One step of the five: its number, its title, the name of what is chosen in
 * it on the right (the label a phone reads, having no hover), and a line under
 * it when another step had to change something here.
 */
function StepCard({
  step,
  title,
  aside,
  corner,
  drop,
  dropping,
  dropLabel,
  children,
}: {
  step: number;
  title: string;
  aside?: string;
  /** Something small drawn in the card's top-right corner (the colour cube). */
  corner?: React.ReactNode;
  /** Makes the whole card a place to drop a file on. */
  drop?: Pick<React.HTMLAttributes<HTMLElement>, "onDragOver" | "onDragLeave" | "onDrop">;
  /** A file is being dragged over it right now. */
  dropping?: boolean;
  dropLabel?: string;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <section
      className="field-card relative rounded-[24px] p-4 lg:flex lg:flex-1 lg:flex-col lg:justify-center lg:px-4 lg:py-2.5"
      aria-label={t("Krok {step}: {title}", { step, title })}
      {...drop}
    >
      {dropping && (
        <div
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-[24px] text-[15px] font-extrabold"
          style={{
            background: "color-mix(in srgb, var(--accent) 16%, var(--color-background) 84%)",
            border: "2px dashed var(--accent)",
            color: "var(--color-foreground)",
          }}
        >
          {dropLabel}
        </div>
      )}
      <div className="flex items-center gap-2.5">
        <span className="step-badge" aria-hidden="true">{step}</span>
        <h3 className="text-[16px] font-extrabold tracking-[0.005em]" style={{ color: "var(--color-foreground)" }}>
          {title}
        </h3>
        {aside && (
          <span
            className="ml-auto truncate text-[13px] font-semibold tracking-[0.01em]"
            style={{ color: "var(--color-foreground-soft)" }}
          >
            {aside}
          </span>
        )}
        {corner && <div className="-my-2 ml-auto">{corner}</div>}
      </div>
      <div className="mt-3.5 lg:mt-2.5">{children}</div>
    </section>
  );
}

/**
 * The letter height, typed straight in. What is typed is kept as it is while
 * typing, and settled into the build's range on Enter or on leaving the field
 * — so "4" on the way to "450" is not snapped up to the minimum mid-word.
 */
function HeightInput({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState<string | null>(null);
  function commit() {
    if (draft === null) return;
    const n = Math.round(Number(draft.replace(",", ".")));
    if (Number.isFinite(n) && n > 0) onChange(Math.min(max, Math.max(min, n)));
    setDraft(null);
  }
  return (
    <label
      className="block cursor-text rounded-2xl px-3.5 py-2.5 lg:py-1.5"
      style={{
        background: "color-mix(in srgb, var(--accent) 12%, var(--color-background))",
        border: "1.5px solid var(--accent)",
      }}
    >
      {/* The allowed range is always written next to the label — it comes
          from the price list for the chosen svietenie and prevedenie, and a
          typed value outside it is settled back into it. */}
      <span className="flex flex-wrap items-baseline justify-between gap-x-2 text-[11.5px] font-bold uppercase tracking-[0.06em]" style={{ color: "var(--color-muted)" }}>
        <span>{label}</span>
        <span className="normal-case tracking-normal" style={{ color: "var(--color-foreground-soft)" }}>
          {t("od {min} do {max} mm", { min, max })}
        </span>
      </span>
      <span className="mt-0.5 flex items-baseline gap-1">
        <input
          type="text"
          inputMode="numeric"
          value={draft ?? String(value)}
          onChange={(e) => setDraft(e.target.value.replace(/[^\d,.]/g, ""))}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === "Enter") { commit(); (e.target as HTMLInputElement).blur(); } }}
          aria-label={t("{label} v mm, {min} až {max}", { label, min, max })}
          className="w-full min-w-0 bg-transparent text-[18px] font-black leading-tight tabular-nums outline-none"
          style={{ color: "var(--color-foreground)" }}
        />
        <span className="text-[14px] font-bold" style={{ color: "var(--color-foreground)" }}>mm</span>
        <span className="ml-1 text-[13px]" aria-hidden="true" style={{ color: "var(--color-muted)" }}>✎</span>
      </span>
    </label>
  );
}

function SizeReadout({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div
      className="rounded-2xl px-3.5 py-2.5 lg:py-1.5"
      style={{
        background: strong ? "color-mix(in srgb, var(--accent) 12%, var(--color-background))" : "var(--color-surface)",
        border: `1.5px solid ${strong ? "var(--accent)" : "var(--color-border)"}`,
      }}
    >
      <p className="text-[11.5px] font-bold uppercase tracking-[0.06em]" style={{ color: "var(--color-muted)" }}>
        {label}
      </p>
      <p className="mt-0.5 text-[18px] font-black leading-tight tabular-nums" style={{ color: "var(--color-foreground)" }}>
        {value}
      </p>
    </div>
  );
}

/** A small labelled row of choices — a projecting sign's shape and sides. */
function ChipRow({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label={label}>
      <span className="mr-1 text-[11px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--color-muted)" }}>
        {label}
      </span>
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          onClick={() => onChange(id)}
          className="rounded-full px-3 py-1 text-[12px] font-bold transition"
          style={value === id
            ? { background: "var(--color-foreground)", color: "var(--color-background)" }
            : { background: "var(--color-surface)", color: "var(--color-foreground-soft)", border: "1px solid var(--color-border)" }}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function Hint({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-2 text-[12.5px] leading-5 tracking-[0.005em]" style={{ color: "var(--color-muted)" }}>
      {children}
    </p>
  );
}

// ── Choices ───────────────────────────────────────────────────────────────────

/** An icon with a short word under it — variants and material groups. */
function OptionTile({
  active,
  disabled,
  label,
  tip,
  tipSub,
  onClick,
  children,
}: {
  active: boolean;
  disabled?: boolean;
  label: string;
  tip: string;
  tipSub?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const tipProps = useTip()(tip, tipSub);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      aria-label={tipSub ? `${tip} — ${tipSub}` : tip}
      disabled={disabled}
      onClick={onClick}
      className="opt-tile"
      {...tipProps}
    >
      {children}
      <span className="opt-label">{label}</span>
    </button>
  );
}

/** A round colour swatch; its name comes up on hover. */
function SwatchDot({
  color,
  metallic,
  clear,
  active,
  label,
  sub,
  glow,
  onClick,
}: {
  color: string;
  active: boolean;
  label: string;
  sub?: string;
  glow?: boolean;
  /** Silver and gold: drawn with a sheen so they read as metal, not grey and ochre. */
  metallic?: boolean;
  /** Clear acrylic: drawn as glass, not as a pale grey. */
  clear?: boolean;
  onClick: () => void;
}) {
  const tipProps = useTip()(label, sub);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      aria-label={label}
      onClick={onClick}
      className="opt-dot h-[22px] w-[22px] shrink-0 sm:h-6 sm:w-6"
      style={{
        background: metallic
          ? `linear-gradient(135deg, #ffffff 0%, ${color} 38%, color-mix(in srgb, ${color} 55%, #000) 70%, ${color} 100%)`
          : clear
            // Clear acrylic: a glassy highlight over a see-through tint.
            ? "linear-gradient(135deg, rgba(255,255,255,.95) 0%, rgba(214,232,238,.55) 45%, rgba(255,255,255,.9) 55%, rgba(190,214,222,.5) 100%)"
            : color,
        // The ring keeps white and black readable on both themes.
        border: "1px solid rgba(0,0,0,.22)",
        boxShadow: active ? undefined : glow ? `0 0 12px ${color}aa` : undefined,
      }}
      {...tipProps}
    />
  );
}

function ColorRow({
  label,
  hint,
  options,
  value,
  onPick,
}: {
  label: string;
  hint: string;
  options: ColorOption[];
  value: string;
  onPick: (c: ColorOption) => void;
}) {
  const t = useT();
  const chosen = options.find((c) => sameColor(c.value, value));
  return (
    // Wide screens: the name sits to the left of its dots, one line per row.
    <div className="lg:flex lg:items-center lg:gap-3">
      <p className="mb-1.5 text-[13px] leading-tight lg:mb-0 lg:w-[128px] lg:shrink-0 lg:truncate" title={hint}>
        <strong style={{ color: "var(--color-foreground)" }}>{label}</strong>
        <span className="font-semibold" style={{ color: "var(--color-muted)" }}> — {chosen ? t(chosen.label) : t("vlastná")}</span>
      </p>
      <div role="radiogroup" aria-label={`${label} — ${hint}`} className="flex gap-1.5">
        {options.map((c) => (
          <SwatchDot
            key={c.id}
            color={c.value}
            metallic={c.finish === "metallic"}
            clear={c.id === "clear"}
            active={sameColor(c.value, value)}
            label={t(c.label)}
            onClick={() => onPick(c)}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * The eight fonts of the price list as dots, each showing the first letter
 * the customer typed, set in that font. A font the current build is not made
 * in is shown dimmed; picking it moves the sign to a build that is.
 */
function FontDots({
  char,
  value,
  availableIn,
  onPick,
}: {
  char: string;
  value: string;
  availableIn: string[];
  onPick: (fontId: string) => void;
}) {
  const tip = useTip();
  const t = useT();
  // Only the fonts this build is made in — anything else is simply not shown.
  const fonts = CATALOGUE_FONTS.filter((id) => availableIn.includes(id));
  return (
    <div role="radiogroup" aria-label={t("Font")} className="flex flex-wrap gap-1.5">
      {fonts.map((id) => {
        const font = fontById(id)!;
        const active = value === id;
        const sub = font.script ? t("písané písmo") : undefined;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={font.name}
            onClick={() => onPick(id)}
            className="opt-dot h-11 w-11 text-[21px] leading-none lg:h-9 lg:w-9 lg:text-[18px]"
            style={{
              fontFamily: font.name,
              background: active ? "var(--color-primary)" : "var(--color-surface)",
              color: active ? "var(--accent-foreground)" : "var(--color-foreground)",
              border: "1px solid var(--color-border)",
            }}
            {...tip(font.name, sub)}
          >
            {char}
          </button>
        );
      })}
    </div>
  );
}

// ── Icons ─────────────────────────────────────────────────────────────────────

/**
 * What a variant looks like, drawn on the customer's own first letter in the
 * chosen font: lit through its face, glowing onto the wall behind it, or not
 * lit at all.
 */
function VariantGlyph({
  variant,
  char,
  fontFamily,
  glowColor,
}: {
  variant: VariantId;
  char: string;
  fontFamily?: string;
  glowColor: string;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const tightId = `vgt-${uid}`;
  const haloId = `vgh-${uid}`;
  const glyph = {
    x: 32,
    y: 45,
    textAnchor: "middle" as const,
    fontSize: 40,
    fontWeight: 900,
    style: fontFamily ? { fontFamily } : undefined,
  };
  // Warm white reads as cream on a light tile; the lit face is drawn in the
  // brand amber-white so it is visibly "on".
  const light = glowColor === "#ffffff" ? "#fff6d6" : glowColor;

  return (
    <svg viewBox="0 0 64 64" width={36} height={36} aria-hidden="true">
      <defs>
        <filter id={tightId} x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation={1.6} result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <filter id={haloId} x="-120%" y="-120%" width="340%" height="340%">
          <feGaussianBlur stdDeviation={6.5} />
        </filter>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="14" fill="#16161b" opacity={variant === "plain" ? 0 : 1} />
      {variant === "front" && (
        <text {...glyph} fill={light} stroke="#2a2a30" strokeWidth={1} filter={`url(#${tightId})`}>{char}</text>
      )}
      {variant === "back" && (
        <>
          <text {...glyph} fill={light} filter={`url(#${haloId})`} opacity={0.95}>{char}</text>
          <text {...glyph} fill="#26262c">{char}</text>
        </>
      )}
      {variant === "plain" && (
        <text {...glyph} fill="currentColor">{char}</text>
      )}
    </svg>
  );
}

/** Hliník / Plast / Plexi, as simple sections through what each is. */
function GroupIcon({ group }: { group: MaterialGroupId }) {
  const common = {
    width: 30,
    height: 30,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.7,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (group === "aluminium") {
    // A channel letter's profile: an aluminium band round a face.
    return (
      <svg {...common}>
        <path d="M4 20V6.5L8 4h12v13.5L16 20H4Z" fill="currentColor" fillOpacity=".12" />
        <path d="M4 6.5h12V20M16 6.5 20 4" />
        <path d="M7.5 10h5M7.5 13.5h5" opacity=".55" />
      </svg>
    );
  }
  if (group === "plastic") {
    // 3D print: a body built up in layers.
    return (
      <svg {...common}>
        <rect x="4" y="5" width="16" height="15" rx="2.5" fill="currentColor" fillOpacity=".12" />
        <path d="M4 9.5h16M4 13.5h16M4 17h16" opacity=".6" />
        <path d="M10 2.5h4l-2 2.5-2-2.5Z" fill="currentColor" />
      </svg>
    );
  }
  // Plexi: a clear sheet catching light at its edge.
  return (
    <svg {...common}>
      <path d="M6 3.5h9l4 4v13H6z" fill="currentColor" fillOpacity=".08" />
      <path d="M15 3.5v4h4" />
      <path d="M9 16.5 15.5 10M9 12.5l3-3" opacity=".6" />
    </svg>
  );
}

// ── Face + wall at a glance ──────────────────────────────────────────────────
// A letter-shaped block seen from a slight angle: the face in front, the wall
// showing as its side band. It is what the two colours look like TOGETHER,
// which neither row of dots can show on its own.
function FaceReturnSwatch({
  face,
  faceImage,
  edge,
  glow,
}: {
  face: string;
  /** A printed face: the logo's artwork instead of a colour. */
  faceImage?: string | null;
  edge: string;
  glow: boolean;
}) {
  const id = useId().replace(/:/g, "");
  return (
    <svg width="58" height="58" viewBox="0 0 58 58" aria-hidden="true" className="h-11 w-11 shrink-0 overflow-visible">
      <defs>
        <linearGradient id={`${id}-gloss`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".45" />
          <stop offset=".45" stopColor="#fff" stopOpacity=".06" />
          <stop offset="1" stopColor="#000" stopOpacity=".12" />
        </linearGradient>
        <linearGradient id={`${id}-top`} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#fff" stopOpacity=".18" />
          <stop offset="1" stopColor="#fff" stopOpacity=".42" />
        </linearGradient>
        <linearGradient id={`${id}-side`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#000" stopOpacity=".22" />
          <stop offset="1" stopColor="#000" stopOpacity=".42" />
        </linearGradient>
        <filter id={`${id}-glow`} x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
        <filter id={`${id}-shadow`} x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="2.2" />
        </filter>
      </defs>

      {/* shadow on the surface it stands on */}
      <ellipse cx="29" cy="52" rx="21" ry="3.2" fill="#000" opacity=".18" filter={`url(#${id}-shadow)`} />

      {/* the wall: top and side, lit and shaded */}
      <path d="M8 17 L19 7 L50 7 L39 17 Z" fill={edge} />
      <path d="M8 17 L19 7 L50 7 L39 17 Z" fill={`url(#${id}-top)`} />
      <path d="M39 17 L50 7 L50 38 L39 48 Z" fill={edge} />
      <path d="M39 17 L50 7 L50 38 L39 48 Z" fill={`url(#${id}-side)`} />
      <path
        d="M8 17 L19 7 L50 7 L50 38 L39 48"
        fill="none"
        stroke="rgba(0,0,0,.28)"
        strokeWidth=".8"
        strokeLinejoin="round"
      />

      {/* the face — a lit one glows on its own surface, not around it */}
      <rect x="8" y="17" width="31" height="31" rx="2.5" fill={face} />
      {faceImage && (
        <>
          <clipPath id={`${id}-face`}>
            <rect x="8" y="17" width="31" height="31" rx="2.5" />
          </clipPath>
          <image
            href={faceImage}
            x="8" y="17" width="31" height="31"
            preserveAspectRatio="xMidYMid slice"
            clipPath={`url(#${id}-face)`}
          />
        </>
      )}
      {glow && (
        <rect x="11" y="20" width="25" height="25" rx="2" fill="#fff" opacity=".45" filter={`url(#${id}-glow)`} />
      )}
      <rect x="8" y="17" width="31" height="31" rx="2.5" fill={`url(#${id}-gloss)`} />
      <rect
        x="8.5" y="17.5" width="30" height="30" rx="2.2"
        fill="none"
        stroke="rgba(255,255,255,.35)"
        strokeWidth=".8"
      />
      <rect x="8" y="17" width="31" height="31" rx="2.5" fill="none" stroke="rgba(0,0,0,.3)" strokeWidth=".8" />
    </svg>
  );
}

function LetterSceneSkeleton() {
  return (
    <div
      className="h-full w-full animate-pulse rounded-[20px]"
      style={{ background: "var(--color-surface-raised)" }}
      aria-hidden="true"
    />
  );
}

// ── Price block rows ──────────────────────────────────────────────────────────

function PriceLine({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span
        className={`text-sm ${bold ? "font-extrabold" : ""}`}
        style={{ color: bold ? "var(--color-foreground)" : "var(--color-foreground-soft)" }}
      >
        {label}
      </span>
      <span
        className={`text-sm ${bold ? "font-extrabold" : "font-semibold"}`}
        style={{ color: "var(--color-foreground)" }}
      >
        {value}
      </span>
    </div>
  );
}

function TechLine({ label, value }: { label: string; value: string }) {
  return (
    <div
      className="flex items-center justify-between gap-3 rounded-xl px-3 py-2"
      style={{ background: "var(--color-background)" }}
    >
      <span className="shrink-0 text-[13px]" style={{ color: "var(--color-muted)" }}>{label}</span>
      <span className="truncate text-[13px] font-bold" style={{ color: "var(--color-foreground)" }}>{value}</span>
    </div>
  );
}
