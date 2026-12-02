export type Realization = {
  id: string;
  title: string;
  client: string;
  year: string;
  category: string;
  featured?: boolean;
  signType: ("illuminated" | "plain")[];
  // build IDs matching lib/options.ts MATERIALS: alurol-upper | alurol-lower |
  // plexi30 | print3d | print3d-solid | plexi-uv
  materials: string[];
  // lib/types.ts LightModeId: front | back | edge. Only set on entries that
  // demonstrate a specific light direction — used to break ties between
  // realizations that share the same material/signType (e.g. alurol lit
  // from the front vs. the same build used for a halo/back effect).
  lightModes?: ("front" | "back" | "edge")[];
  tags: string[];
  // Hlavná fotka realizácie z novej stránky 4from.media (jej og:image),
  // uložená tu v /public/realizacie/ — nezávisí od cudzieho servera, ktorý
  // pri prerobení stránky zmenil adresy všetkých obrázkov.
  image: string;
  url: string;
};

export const realizations: Realization[] = [

  // ── ILLUMINATED ─────────────────────────────────────────────────────────────

  {
    id: "garo-burger",
    title: "Garo Burger – Svetelné Logo",
    client: "Burger house Garo s. r. o.",
    year: "04/2025",
    category: "Svetelné písmo",
    featured: true,                      // fallback keď nič nesedí
    signType: ["illuminated"],
    materials: ["print3d", "plexi30"],
    tags: ["reštaurácia", "pismo", "exterier", "halo", "fast-food"],
    image: "/realizacie/garo-burger.webp",
    url: "https://www.4from.media/realizacie/garo-burger-svetelne-logo/",
  },

  {
    id: "chlebicek",
    title: "Chlebíček – Svetelné Logo",
    client: "NOIRES s. r. o.",
    year: "03/2025",
    category: "Svetelné logo",
    signType: ["illuminated"],
    materials: ["plexi30"],
    tags: ["food", "logo", "interier", "front", "halo", "bistro"],
    image: "/realizacie/chlebicek.webp",
    url: "https://www.4from.media/realizacie/chlebicek-svetelna-reklama/",
  },

  {
    id: "banovecka-mliekaren",
    title: "Bánovecká Mliekareň – Interierové Svetelné Logo",
    client: "MILSY a.s.",
    year: "05/2026",
    category: "Svetelné logo",
    signType: ["illuminated"],
    materials: ["plexi30", "alurol-upper"],
    tags: ["logo", "interier", "halo", "combined", "potravinarstvo"],
    image: "/realizacie/banovecka-mliekaren.webp",
    url: "https://www.4from.media/realizacie/banovecka-mliekaren-interierove-svetelne-logo/",
  },

  {
    id: "ak-barbers",
    title: "AK Barbers – Svetelné Logo a Neon Flex",
    client: "AK Barbers",
    year: "08/2025",
    category: "Svetelná reklama",
    signType: ["illuminated"],
    materials: ["plexi30", "print3d"],
    tags: ["barber", "pismo", "exterier", "halo", "combined"],
    image: "/realizacie/ak-barbers.webp",
    url: "https://www.4from.media/realizacie/ak-barbers-svetelna-reklama/",
  },

  {
    id: "neobalance",
    title: "Neobalance – 3D Podsvietené Logo",
    client: "Neobalance",
    year: "03/2025",
    category: "Svetelné logo",
    signType: ["illuminated"],
    materials: ["print3d"],
    tags: ["logo", "interier", "wellness", "front", "3d-tlac"],
    image: "/realizacie/neobalance.webp",
    url: "https://www.4from.media/realizacie/neobalance-3d-podsvietene-logo/",
  },

  {
    id: "mestska-policia",
    title: "Mestská Polícia Trenčín – Svetelné Logo",
    client: "Mesto Trenčín",
    year: "08/2025",
    category: "Svetelné písmo",
    signType: ["illuminated"],
    materials: ["alurol-upper"],
    tags: ["logo", "verejne", "exterier", "halo"],
    image: "/realizacie/mestska-policia.webp",
    url: "https://www.4from.media/realizacie/mestska-policia-trencin-svetelne-logo/",
  },

  {
    id: "milsy-svetelna-reklama",
    title: "Milsy – Svetelná Reklama",
    client: "Milsy a.s.",
    year: "07/2024",
    category: "Svetelná reklama",
    signType: ["illuminated"],
    materials: ["alurol-upper", "plexi30"],
    tags: ["logo", "exterier", "halo", "combined"],
    image: "/realizacie/milsy-svetelna-reklama.webp",
    url: "https://www.4from.media/realizacie/milsy-a-s-svetelna-reklama/",
  },

  // ── PLAIN ────────────────────────────────────────────────────────────────────

  {
    id: "gentleman",
    title: "Gentleman – 3D Plexi Písmo",
    client: "GENTLEMAN fasthion s.r.o.",
    year: "05/2021",
    category: "3D písmo",
    signType: ["plain", "illuminated"],
    materials: ["plexi30"],
    tags: ["fashion", "plexi", "pismo", "interier", "premium"],
    image: "/realizacie/gentleman.webp",
    url: "https://www.4from.media/realizacie/gentleman-3d-plexi-pismo/",
  },

  {
    id: "medicentrum-navig",
    title: "Medicentrum – Navigačný Systém",
    client: "FARMENA s.r.o.",
    year: "03/2025",
    category: "3D písmo",
    signType: ["plain"],
    materials: ["plexi-uv", "alurol-upper"],
    tags: ["medicinska", "navigacia", "interier", "plain", "pismo"],
    image: "/realizacie/medicentrum-navig.webp",
    url: "https://www.4from.media/realizacie/medicentrum-navigacny-system/",
  },

  {
    id: "matchiaren-kiosk",
    title: "Matchiareň – 3D Tlač Loga na Kiosk",
    client: "Matchiareň",
    year: "2025",
    category: "3D tlač",
    signType: ["plain"],
    materials: ["print3d"],
    tags: ["logo", "kiosk", "plain", "3d-tlac", "gastro"],
    image: "/realizacie/matchiaren-kiosk.webp",
    url: "https://www.4from.media/realizacie/matchiaren-3d-tlac-loga-na-kiosk/",
  },

  {
    id: "tauros-tech",
    title: "Tauros.Tech – Brand Predajne",
    client: "Autoprima s.r.o.",
    year: "09/2024",
    category: "Store dizajn",
    signType: ["plain"],
    materials: ["plexi-uv", "print3d"],
    tags: ["auto", "store-dizajn", "plain", "pismo", "interier"],
    image: "/realizacie/tauros-tech.webp",
    url: "https://www.4from.media/realizacie/tauros-tech-brand-predajne/",
  },

  {
    id: "zmrzlina-skalka",
    title: "Zmrzlina Skalka – Reklamné Označenie",
    client: "Zmrzlina Skalka",
    year: "06/2026",
    category: "Store dizajn",
    signType: ["plain"],
    materials: ["plexi-uv"],
    tags: ["store", "exterier", "plain", "gastro"],
    image: "/realizacie/zmrzlina-skalka.webp",
    url: "https://www.4from.media/realizacie/zmrzlina-skalka/",
  },

  // ── UKÁŽKY Z DIELNE — lokálne fotky podľa materiálu / svietenia ─────────────
  // Vlastné referenčné zábery (nie konkrétny klientský projekt), aby zákazník
  // videl presne tú kombináciu materiálu a svietenia, ktorú si vyklikal.

  {
    id: "ukazka-3d-tlac-svetlo-spredu",
    title: "3D tlačené písmo — svetlo spredu",
    client: "rozsvietTO",
    year: "2026",
    category: "3D tlač so svetlom",
    signType: ["illuminated"],
    materials: ["print3d"],
    lightModes: ["front"],
    tags: ["3d-tlac", "svetelne", "front", "ukazka"],
    image: "/realizacie-ukazky/3d-tlac-svetlo-spredu.avif",
    url: "/blog/3d-tlac-svetlo-spredu",
  },

  {
    id: "ukazka-3d-tlac-plne",
    title: "3D tlačené písmo naplno — bez podsvietenia",
    client: "rozsvietTO",
    year: "2026",
    category: "3D tlač",
    signType: ["plain"],
    materials: ["print3d-solid"],
    tags: ["3d-tlac", "plain", "bez-svetla", "ukazka"],
    image: "/realizacie-ukazky/3d-tlac-plne-bez-svetla.avif",
    url: "/blog/3d-tlac-plne-pismo-bez-svetla",
  },

  {
    id: "ukazka-alurol-spredu",
    title: "Alurol — podsvietenie spredu",
    client: "rozsvietTO",
    year: "2026",
    category: "Hliníkový profil",
    signType: ["illuminated"],
    materials: ["alurol-upper", "alurol-lower"],
    lightModes: ["front"],
    tags: ["alurol", "svetelne", "front", "exterier", "ukazka"],
    image: "/realizacie-ukazky/alurol-svetlo-spredu.avif",
    url: "/blog/alurol-podsvietenie-spredu",
  },

  {
    id: "ukazka-plexi-nesvetelne",
    title: "Plexi s UV tlačou — bez podsvietenia",
    client: "rozsvietTO",
    year: "2026",
    category: "Plexisklo",
    signType: ["plain"],
    materials: ["plexi-uv"],
    tags: ["plexi", "plain", "bez-svetla", "interier", "ukazka"],
    image: "/realizacie-ukazky/plexi-nesvetelne.avif",
    url: "/blog/plexisklo-bez-podsvietenia",
  },

  {
    id: "ukazka-plexi30-spredu-hrana",
    title: "30 mm plexi — svetlo spredu aj z hrany",
    client: "rozsvietTO",
    year: "2026",
    category: "Svetelné plexi",
    signType: ["illuminated"],
    materials: ["plexi30"],
    lightModes: ["front", "edge"],
    tags: ["plexi30", "svetelne", "front", "edge", "ukazka"],
    image: "/realizacie-ukazky/plexi30-svetlo-spredu-a-hrany.avif",
    url: "/blog/plexi-30mm-svetlo-spredu-a-hrany",
  },

  {
    id: "ukazka-svietenie-hranami",
    title: "Svietenie hranami — detail na 30 mm plexi",
    client: "rozsvietTO",
    year: "2026",
    category: "Svetelné plexi",
    signType: ["illuminated"],
    materials: ["plexi30"],
    lightModes: ["edge"],
    tags: ["plexi30", "svetelne", "edge", "detail", "ukazka"],
    image: "/realizacie-ukazky/svietenie-hranami.avif",
    url: "/blog/svietenie-hranami-detail",
  },

  {
    id: "ukazka-halo-efekt",
    title: "Halo efekt — svetlo spoza písmena",
    client: "rozsvietTO",
    year: "2026",
    category: "Hliníkový profil",
    signType: ["illuminated"],
    materials: ["alurol-upper", "alurol-lower"],
    lightModes: ["back"],
    tags: ["alurol", "halo", "back", "exterier", "ukazka"],
    image: "/realizacie-ukazky/halo-svetlo-zozadu.avif",
    url: "/blog/halo-efekt-svetlo-zozadu",
  },
];

// ── Prisma model (pripravený na zapnutie) ─────────────────────────────────────
//
// model Realization {
//   id        String   @id @default(cuid())
//   title     String
//   client    String
//   year      String
//   category  String
//   featured  Boolean  @default(false)
//   signType  String[]
//   materials String[]
//   tags      String[]
//   image     String
//   url       String
//   createdAt DateTime @default(now())
//   updatedAt DateTime @updatedAt
// }
//
// Server component / route:
//   const rows = await prisma.realization.findMany({ orderBy: { createdAt: "desc" } });
