/**
 * Simpson Strong-Tie connector catalog (subset): loader and types for simpson.json.
 *
 * The values are transcribed from Simpson Strong-Tie published catalog pages (Wood Construction Connectors
 * C-C-2021 / C-C-2024 / C-C-2026) and ICC-ES ESR-2611; every product names its source, catalog edition and page. The data is
 * educational: check every value against the current catalog and the code report (see `provenance.disclaimer`).
 *
 * Units: inches, pounds. Allowable loads are ASD per product row.
 */
import raw from './simpson.json';

export type ConnectorFamily = 'truss-tie' | 'twist-strap' | 'lateral-clip' | 'holddown' | 'holddown-anchor' | 'sill-anchor' | 'post-base' | 'post-cap';

/** Load directions used by the catalog tables. f1 / f2: lateral parallel / perpendicular to the wall plate. */
export type LoadDirection = 'uplift' | 'down' | 'f1' | 'f2' | 'lateral' | 'lateralG' | 'lateralH' | 'tension';

export type Duration = '160' | '100' | 'fixed';

/** One tabulated allowable load (lb). */
export interface DirectionalValue {
  /** Douglas fir-larch / southern pine value. */
  dfsp: number;
  /** Spruce-pine-fir / hemlock-fir value, when the catalog tabulates it. */
  spf?: number;
  /** Value in SDC C-F where the catalog gives a separate earthquake column (DF/SP and SPF/HF). */
  sdcCF?: number;
  spfSdcCF?: number;
  /** Uncracked-concrete values (cracked is the default dfsp / sdcCF). */
  uncracked?: { dfsp: number; sdcCF?: number };
  /** '160': tabulated for wind / earthquake (160 column); '100': tabulated at normal duration; 'fixed': never adjusted. Default '160'. */
  duration?: Duration;
}

export interface FastenerSpec {
  qty: number;
  /** e.g. '0.131 x 2-1/2 nail', '1/4 x 2-1/2 SDS screw'. */
  type: string;
  /** Which member the fasteners go into. */
  to?: string;
}

export interface ProductVariant {
  id: string;
  label?: string;
  fasteners: FastenerSpec[];
  /** Minimum wood member (thickness x width), in. */
  minMember?: { t: number; w: number };
  deflection?: number;
  footprint?: { width: number; length: number };
  dims?: Record<string, number>;
  allowable: Partial<Record<LoadDirection, DirectionalValue>>;
}

export interface AnchorLocationLoads {
  wind: number;
  sdcCF: number;
  sdcAB: number;
}

export interface AnchorData {
  diameter: number;
  threadLength?: number | null;
  length: number;
  minStemWidth: number;
  /** Required embedment length le, in. */
  embedment: number;
  /** Minimum edge distance from the concrete edge to the bolt centre, in. */
  minEdge: number;
  minEndContinuous: number;
  /** Minimum end distance at a corner / wall end for the tabulated corner / end loads, in. */
  endCorner: number;
  minSpacing: number;
  minConcreteFc: number;
  rebar: string;
  tension: { continuous: AnchorLocationLoads; corner: AnchorLocationLoads; end: AnchorLocationLoads };
  /** Higher values for stronger concrete (SB7/8x24 at f'c >= 3,000 psi, continuous wall). */
  fcBoost?: { minFc: number; continuous: Partial<AnchorLocationLoads> };
}

export interface SillAnchorData {
  embedment: number;
  minEndDistance: number;
  minSpacing: number;
  minStemWidth: number;
  minConcreteFc: number;
  embedmentNote?: string;
}

export interface SourceRef {
  ref: string;
  page: number | string;
}

export interface CatalogSource {
  title: string;
  url: string;
  catalog: string;
}

export interface CatalogProduct {
  id: string;
  model: string;
  family: ConnectorFamily;
  description: string;
  gauge?: number;
  /** Required anchor rod diameter, in (hold-downs, post bases). */
  anchorDia?: number;
  anchorQty?: number;
  postNominal?: string;
  source: SourceRef;
  productPage?: string;
  variants: ProductVariant[];
  anchor?: AnchorData | SillAnchorData;
  notes: string[];
}

export interface ConnectorCatalog {
  provenance: {
    title: string;
    transcribed: string;
    disclaimer: string;
    durationNote: string;
    speciesNote: string;
    spfFallbackFactor: number;
    esrReports: Record<string, string>;
    esrHints: string;
    kneeBraceHardware: string;
  };
  sources: Record<string, CatalogSource>;
  products: CatalogProduct[];
}

export class ConnectorCatalogError extends Error {}

/** Validate the shape of the catalog JSON (the data is hand transcribed, so check it on load). */
export function validateCatalog(c: ConnectorCatalog): void {
  const ids = new Set<string>();
  for (const p of c.products) {
    if (ids.has(p.id)) throw new ConnectorCatalogError(`duplicate product id ${p.id}`);
    ids.add(p.id);
    if (!c.sources[p.source.ref]) throw new ConnectorCatalogError(`${p.id}: unknown source ${p.source.ref}`);
    if (p.variants.length === 0) throw new ConnectorCatalogError(`${p.id}: no variants`);
    for (const v of p.variants) {
      for (const [dir, val] of Object.entries(v.allowable)) {
        if (!val || !(val.dfsp > 0)) throw new ConnectorCatalogError(`${p.id}/${v.id}: bad ${dir} allowable`);
        if (val.spf !== undefined && val.spf > val.dfsp) throw new ConnectorCatalogError(`${p.id}/${v.id}: SPF/HF ${dir} exceeds DF/SP`);
      }
    }
  }
}

export const CONNECTOR_CATALOG: ConnectorCatalog = raw as unknown as ConnectorCatalog;
validateCatalog(CONNECTOR_CATALOG);

export function catalogProducts(family?: ConnectorFamily): CatalogProduct[] {
  return family ? CONNECTOR_CATALOG.products.filter((p) => p.family === family) : CONNECTOR_CATALOG.products;
}

export function getProduct(id: string): CatalogProduct {
  const p = CONNECTOR_CATALOG.products.find((x) => x.id === id);
  if (!p) throw new ConnectorCatalogError(`unknown connector ${id}`);
  return p;
}

export function productSource(p: CatalogProduct): CatalogSource & { page: number | string } {
  const s = CONNECTOR_CATALOG.sources[p.source.ref];
  if (!s) throw new ConnectorCatalogError(`${p.id}: unknown source ${p.source.ref}`);
  return { ...s, page: p.source.page };
}

export const CATALOG_DISCLAIMER = CONNECTOR_CATALOG.provenance.disclaimer;
