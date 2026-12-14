/**
 * Lateral force-resisting system design of the building: wind and seismic on the roof diaphragm, the four
 * wall lines, shear walls (sheathed wood) or knee-braced frames with gussets (open post and beam, steel),
 * hold-downs, drift, the diaphragm check, the base reactions and the bracing for the 3D view. Pure.
 *
 *   designLateralSystem({ geometry, demand, walls, wallDesign }) -> LateralDesign
 *
 * Gravity comes from the wall design's truss reactions (WallLoad dead / snow / roof live per truss, over
 * the truss spacing) so the reactions match the Walls & Beams tab. With no wind and no seismic demand the
 * design has no checks and the base reactions carry gravity only.
 */
import type { BuildingGeometry, LateralDemand, LateralDirection } from '@/building/contract';
import { getLumber, getLumberValues, getSection } from '@/data';
import type { WallDesign, WallInput } from '@/design/walls';
import type { Assembly } from '@/design/walls/postBeam';
import { postSections, type PostSection } from '@/design/walls/posts';
import { steelPostCandidates, type SteelAssembly } from '@/design/walls/steelPostBeam';
import { itemOk, type WallLoad } from '@/design/walls/types';
import { STEEL_E } from '@/steel/grades';
import { trimNumber, withThousands } from '@/units';
import { analyzeFrame, portalBraceForce, type FrameMember } from './frameAnalysis';
import { designSteelFrame, designWoodFrame, frameCases, woodBraceCandidates, type Gravity } from './frameDesign';
import { DIRECTIONS, directionForces, lineDemands, linesOf, redundancy, wallLines } from './forces';
import { baseReactions, frameBracing, sheathingPanel, type LateralPoint, type LineGravity, type LineLateral } from './reactions';
import { ASD_SEISMIC, ASD_WIND, DIAPHRAGM_ASPECT, DIAPHRAGM_NAILING, getSheathing, specificGravityFactor } from './sdpws';
import { designShearWallLine, postBaySegments, studSegments } from './shearWalls';
import { allowableDrift, selectSeismicSystem } from './systems';
import { BRACE_LEG_MAX, BRACE_LEG_MIN, defaultLateralInput, type DiaphragmCheck, type DirectionForces, type FrameLine, type LateralDesign, type LateralWallInput, type ShearWallLine, type ShearWallSegment, type WallLineId } from './types';

export interface LateralDesignInput {
  geometry: BuildingGeometry;
  demand: LateralDemand;
  walls: WallInput;
  /** The gravity design of the walls (truss reactions, sizes); null when there is no analysis yet. */
  wallDesign: WallDesign | null;
}

const lb = (v: number): string => `${withThousands(trimNumber(v, 0))} lb`;
const G_ACC = 386.09; // in/s^2

/** The lateral inputs of a wall input, with defaults for missing fields (older saved designs). */
export function lateralInputOf(walls: WallInput): LateralWallInput {
  return { ...defaultLateralInput(), ...(walls.lateral ?? {}) };
}

interface Frames {
  post: { wood: PostSection | null; steel: SteelAssembly['post'] | null };
  beam: FrameMember;
  woodBeam: Assembly['beam'] | null;
  steelBeam: SteelAssembly['beam'] | null;
  /** Gravity bending use of the beam per lb of post gravity load, at CD 1.6 (wood) or ASD (steel). */
  gravityPerLb: number;
}

/** Wood beam bending use per lb of post load, rescaled from its governing CD to 1.6 (bending stress is proportional to the post load). */
function woodGravityPerLb(a: Assembly | undefined, wd: WallDesign | null): number {
  const item = a?.items.find((i) => i.id === 'bending');
  if (!a || !item) return 0;
  const CD = wd?.selected?.combos.find((c) => c.label === item.combo)?.CD ?? 1;
  const load = wd?.postBeam ? a.postLoad : 0;
  return load > 0 ? (item.ratio * CD) / 1.6 / load : 0;
}

/** The gravity post and every larger post of the same kind, as frame members. */
function largerPosts(fm: Frames, walls: WallInput): Frames[] {
  const out: Frames[] = [fm];
  if (fm.post.wood) {
    const base = fm.post.wood;
    for (const p of postSections(walls.postBeam.postSpecies)) {
      if (p.A > base.A + 1e-9 && Math.min(p.t, p.w) >= Math.min(base.t, base.w) - 1e-9) out.push({ ...fm, post: { wood: p, steel: null } });
    }
  } else if (fm.post.steel) {
    const base = fm.post.steel;
    for (const p of steelPostCandidates(walls.postBeam.steel.grade)) {
      if (p.weightPlf > base.weightPlf + 1e-9 && p.H >= base.H) out.push({ ...fm, post: { wood: null, steel: p } });
    }
  }
  return out;
}

function frameMembers(walls: WallInput, wd: WallDesign | null): Frames | null {
  if (walls.postBeam.system === 'steel') {
    const d = wd?.steelPostBeam;
    const a = d?.recommended?.assembly ?? d?.posts.reduce<SteelAssembly | undefined>((m, p) => (!m || p.ratio < m.ratio ? p : m), undefined);
    if (!a) return null;
    return {
      post: { wood: null, steel: a.post },
      beam: { E: STEEL_E * 1000, A: a.beam.A, I: a.beam.I },
      woodBeam: null,
      steelBeam: a.beam,
      gravityPerLb: (a.items.find((i) => i.id === 'bending')?.ratio ?? 0) / Math.max(a.postLoad, 1),
    };
  }
  const d = wd?.postBeam;
  const a = d?.recommended?.assembly ?? d?.posts.reduce<Assembly | undefined>((m, p) => (!m || p.ratio < m.ratio ? p : m), undefined);
  const post = a?.post ?? postSections(walls.postBeam.postSpecies).find((p) => p.id === '6x6') ?? null;
  if (!post) return null;
  const beam = a?.beam ?? null;
  return {
    post: { wood: post, steel: null },
    beam: beam ? { E: beam.E, A: beam.A, I: beam.I } : { E: post.E, A: post.A, I: (post.t * post.w ** 3) / 12 },
    woodBeam: beam,
    steelBeam: null,
    gravityPerLb: woodGravityPerLb(a, wd),
  };
}

/** Even post positions along a line: n = ceil(length / spacing) bays. */
export function postPositions(length: number, spacing: number): number[] {
  const n = Math.max(1, Math.ceil(length / spacing - 1e-9));
  return Array.from({ length: n + 1 }, (_, i) => (i * length) / n);
}

export function designLateralSystem(inp: LateralDesignInput): LateralDesign {
  const { geometry: g, demand, walls, wallDesign: wd } = inp;
  const lat = lateralInputOf(walls);
  const material = g.wallMaterial;
  const frames = material === 'steel' || g.wallSystem === 'post-beam-open';
  const stud = g.wallSystem === 'stud-sheathed';
  const notes: string[] = [];
  const unverified: string[] = [];
  const lines = wallLines(g);
  const sheathing = getSheathing(lat.sheathing);
  const seismic = demand.seismic;
  const wind = demand.wind;

  // Gravity per line from the wall design (per truss over the truss spacing), plus the stud wall weight.
  const loads: WallLoad[] = wd?.walls ?? [];
  const left = loads[0] ?? null;
  const right = loads[loads.length - 1] ?? null;
  const perFt = (w: WallLoad | null): LineGravity => (w ? { D: w.deadPlf, S: w.snowPlf, Lr: (w.roofLive * 12) / w.spacing } : { D: 0, S: 0, Lr: 0 });
  const wallWeightPlf = stud ? (walls.stud.wallWeightPsf * walls.stud.height) / 12 : 0;
  const gravity: Record<WallLineId, LineGravity> = {
    left: { ...perFt(left), D: perFt(left).D + wallWeightPlf },
    right: { ...perFt(right), D: perFt(right).D + wallWeightPlf },
    front: { D: wallWeightPlf, S: 0, Lr: 0 },
    back: { D: wallWeightPlf, S: 0, Lr: 0 },
  };
  const interior = loads.slice(1, -1).map((w) => {
    const x0 = left?.x ?? 0;
    const x1 = right?.x ?? 1;
    return { x: x1 > x0 ? ((w.x - x0) / (x1 - x0)) * g.span : g.span / 2, gravity: perFt(w) };
  });
  const roofDeadPsf = left && right ? ((left.dead + right.dead) / ((g.span / 12) * (left.spacing / 12))) : 0;
  const trib = { left: (g.span / 2 + g.overhangLeft) / 12, right: (g.span / 2 + g.overhangRight) / 12 };
  const upliftPsf = wind ? Math.max(0, wind.roofUpliftPsf) : 0;
  const upliftPlf: Record<WallLineId, number> = { left: upliftPsf * trib.left, right: upliftPsf * trib.right, front: 0, back: 0 };

  // System.
  const heightFt = (g.eaveHeight + g.ridgeHeight) / 2 / 12;
  const system = seismic ? selectSeismicSystem({ wallSystem: g.wallSystem, material, sdc: seismic.sdc, heightFt, roofDeadPsf }) : null;

  // Layout per line.
  const h = stud ? g.eaveHeight : walls.postBeam.postHeight;
  const swHeight = g.eaveHeight;
  const postSpacing = walls.postBeam.postSpacing;
  const segments: Partial<Record<WallLineId, ShearWallSegment[]>> = {};
  const postPos: Record<WallLineId, number[]> | null = stud ? null : { left: [], right: [], front: [], back: [] };
  for (const l of lines) {
    if (postPos) postPos[l.id] = postPositions(l.length, postSpacing);
    if (!frames) segments[l.id] = stud ? studSegments(l.length, lat.openingPercent, swHeight) : postBaySegments(l.length, postSpacing, lat.openingPercent, swHeight);
  }
  const rhoOf = (dir: LateralDirection): { rho: number; reason: string } => {
    const ls = linesOf(lines, dir);
    if (frames) return redundancy(seismic?.sdc ?? 'A', ls.map((l) => (postPos?.[l.id]?.length ?? 1) - 1), 'frames');
    return redundancy(seismic?.sdc ?? 'A', ls.map((l) => (2 * (segments[l.id] ?? []).reduce((s, x) => s + x.length, 0)) / swHeight), 'shear walls');
  };
  const forces = Object.fromEntries(DIRECTIONS.map((d) => [d, directionForces(d, demand, system, rhoOf(d))])) as Record<LateralDirection, DirectionForces>;
  const demands = lineDemands(lines, forces);
  const demandOf = (id: WallLineId) => demands.find((d) => d.line === id)!;

  const shearWalls: ShearWallLine[] = [];
  const frameLines: FrameLine[] = [];
  const lateral: Record<LateralDirection, LineLateral[]> = { transverse: [], longitudinal: [] };
  const bracing: LateralDesign['bracing'] = [];
  let framePost = '';
  const hasLateral = !!(seismic || wind);

  if (!frames) {
    const studLumber = walls.stud.lumber;
    let chordE: number;
    let chordA: number;
    let framingG: number;
    if (stud) {
      const width = Number(walls.stud.size.split('x')[1]);
      const sec = getSection(walls.stud.size);
      chordE = getLumberValues(studLumber, width).E ?? 1.4e6;
      chordA = 2 * sec.A;
      framingG = getLumber(studLumber).G ?? 0.42;
    } else {
      const fm = frameMembers(walls, wd);
      const post = fm?.post.wood ?? postSections(walls.postBeam.postSpecies)[0]!;
      chordE = post.E;
      chordA = post.A;
      framingG = post.G;
    }
    for (const l of lines) {
      const segs = segments[l.id]!;
      const d = demandOf(l.id);
      const sw = designShearWallLine({
        line: l,
        demand: d,
        segments: segs,
        height: swHeight,
        sheathing,
        nailSpacing: lat.nailSpacing,
        framingG,
        chordE,
        chordA,
        deadPlf: gravity[l.id].D,
        upliftPlf: upliftPlf[l.id],
        seismic,
        Cd: system?.Cd ?? 1,
        rho: forces[l.direction].rho,
        holddownSlip: lat.holddownSlip,
      });
      if (hasLateral) shearWalls.push(sw);
      const rS = sw.items.find((i) => i.id === 'sw-seismic')?.ratio ?? 0;
      const rW = sw.items.find((i) => i.id === 'sw-wind')?.ratio ?? 0;
      d.governs = d.E <= 0 && d.W <= 0 ? 'none' : rS >= rW ? 'seismic' : 'wind';
      // Reactions: segment shares per lb of line force.
      const eff = sw.effectiveLength;
      const pts: LateralPoint[] = [];
      for (const s of segs) {
        if (s.aspectFactor <= 0 || eff <= 0) continue;
        const share = (s.aspectFactor * s.length) / eff;
        const T = (share * swHeight) / s.length;
        if (stud) {
          pts.push({ s: s.s0, h: 0, v: T, kind: 'holddown' }, { s: s.s1, h: 0, v: -T, kind: 'holddown' });
        } else {
          pts.push({ s: s.s0, h: share / 2, v: T, kind: 'post' }, { s: s.s1, h: share / 2, v: -T, kind: 'post' });
        }
      }
      lateral[l.direction].push({ line: l, E: d.E, W: d.W, points: pts, sillAsLine: stud });
      segs.forEach((s, i) => bracing.push(sheathingPanel(l, s.s0, s.s1, swHeight, sheathing.thickness, i)));
    }
    notes.push(
      `Shear walls: ${sheathing.label} (${sheathing.grade}, SDPWS 2021 Table 4.3A), blocked, on ${stud ? `${walls.stud.size} studs` : 'the posts and blocking between them'}; framing specific gravity ${framingG.toFixed(2)} (factor ${specificGravityFactor(framingG).toFixed(2)}).`,
      stud
        ? `Each wall line is one full-height shear wall${lat.openingPercent > 0 ? `, less ${lat.openingPercent}% for openings (two end segments)` : ''}; end posts (chords) are two ${walls.stud.size} studs.`
        : `Each sheathed post bay is a full-height shear wall segment ${trimNumber(postSpacing / 12, 1)} ft or less wide; the posts are the chords and hold-down posts.${lat.openingPercent > 0 ? ` ${lat.openingPercent}% of the bays are taken as open (doors, windows), the open bays in the middle of the line.` : ''}`,
      'Shear walls of a line share the line force in proportion to capacity (segments over 2:1 multiplied by 2 bs / h, SDPWS 2021 4.3.5.5.1 Exception 1). Panel edges are blocked.',
      `Hold-down elongation Delta_a = ${lat.holddownSlip} in in Eq. 4.3-1 (an assumed typical value; use the chosen hold-down's published deflection at its load).`,
    );
    if (sheathing.nail === '10d') notes.push('10d common nails with hold-downs: the nominal unit shear is multiplied by 0.92 (SDPWS 2021 Table 4.3A footnote 10).');
    if (seismic && ['D', 'E', 'F'].includes(seismic.sdc) && shearWalls.some((s) => s.nailSpacing <= 3)) {
      notes.push('Edge nails at 3 in or closer in SDC D to F: SDPWS 4.3.7.1 requires 3x (or two nailed 2x) framing at adjoining panel edges where the nominal unit shear is over 700 plf (check the detail).');
    }
  } else {
    const fm = frameMembers(walls, wd);
    const a0 = Math.min(Math.max(lat.braceLeg, BRACE_LEG_MIN), BRACE_LEG_MAX);
    if (!fm) {
      notes.push('No post and beam design yet (no truss analysis): the knee-braced frames cannot be checked.');
    } else {
      const woodPosts = postSections(walls.postBeam.postSpecies);
      const braces = fm.post.wood ? woodBraceCandidates(walls.stud.lumber, woodPosts) : [];
      interface FrameRun {
        frameLines: FrameLine[];
        lateral: LineLateral[];
        bracing: LateralDesign['bracing'];
      }
      const runWith = (fmu: Frames): FrameRun => {
        const run: FrameRun = { frameLines: [], lateral: [], bracing: [] };
        for (const l of lines) {
          const pos = postPos![l.id];
          const bays = pos.length - 1;
          const bayWidth = l.length / bays;
          const a = Math.min(a0, bayWidth / 2 - 1, h / 2);
          const postMember: FrameMember = fmu.post.wood
            ? { E: fmu.post.wood.E, A: fmu.post.wood.A, I: (fmu.post.wood.t * fmu.post.wood.w ** 3) / 12 }
            : { E: STEEL_E * 1000, A: fmu.post.steel!.sec.A, I: fmu.post.steel!.sec.Ix };
          const braceA = fmu.post.wood ? (braces.find((b) => b.id === lat.braceSize) ?? braces.find((b) => b.id === '4x4') ?? braces[0]!).A : fmu.post.steel!.sec.A;
          const braceE = fmu.post.wood ? fmu.post.wood.E : STEEL_E * 1000;
          const analysis = analyzeFrame({ bays, bayWidth, height: h, leg: a, post: postMember, beam: fmu.beam, brace: { E: braceE, A: braceA } });
          const d = demandOf(l.id);
          const long = l.direction === 'longitudinal';
          const gr = gravity[l.id];
          const postG: Gravity = long ? { D: (gr.D * bayWidth) / 12, S: (gr.S * bayWidth) / 12, Lr: (gr.Lr * bayWidth) / 12 } : { D: 0, S: 0, Lr: 0 };
          const lineG: Gravity = long ? { D: (gr.D * l.length) / 12, S: (gr.S * l.length) / 12, Lr: (gr.Lr * l.length) / 12 } : { D: 0, S: 0, Lr: 0 };
          const cases = frameCases(d.seismicAsd, d.windAsd, seismic?.SDS ?? 0, postG, lineG);
          let items: FrameLine['items'];
          let gusset: string[];
          let braceLabel: string;
          let braceForce: number;
          let combo: string;
          let braceGeo: { t: number; d: number };
          let gussetGeo: { thickness: number; length: number; width: number };
          if (fmu.post.wood) {
            const wb = fmu.woodBeam;
            const r = designWoodFrame({
              analysis,
              cases,
              post: fmu.post.wood,
              beam: wb ? { S: wb.S, Fb: wb.Fb * wb.sizeFactor(bayWidth / 12), label: wb.label, gravityPerLb: fmu.gravityPerLb, G: wb.G, E: wb.E, A: wb.A } : null,
              braceSize: lat.braceSize,
              braces,
              boltDiameter: walls.postBeam.boltDiameter,
              beamWidth: wb?.b ?? fmu.post.wood.t,
            });
            items = r.items;
            gusset = r.gusset;
            braceLabel = r.brace.label;
            braceForce = r.braceForce;
            combo = r.combo;
            braceGeo = { t: r.brace.t, d: r.brace.d };
            const D = walls.postBeam.boltDiameter;
            gussetGeo = { thickness: 0.25, length: 9 * D + 4 * D, width: r.brace.d };
          } else {
            const sb = fmu.steelBeam!;
            const r = designSteelFrame({
              analysis,
              cases,
              post: fmu.post.steel!,
              beam: { label: sb.label, Mc: sb.flexure(Math.min(g.trussSpacing, bayWidth)).Mc, gravityPerLb: fmu.gravityPerLb },
              braceSize: lat.braceSize,
              gradeId: walls.postBeam.steel.grade,
            });
            items = r.items;
            gusset = r.gussetText;
            braceLabel = r.brace.label;
            braceForce = r.braceForce;
            combo = r.combo;
            braceGeo = { t: r.brace.H, d: r.brace.H };
            gussetGeo = { thickness: r.gusset.tg, length: r.gusset.Lw + 2, width: r.gusset.whitmore };
          }
          const Ie = seismic?.Ie ?? 1;
          const limit = allowableDrift(h, Ie);
          const rho = forces[l.direction].rho;
          const sdcHigh = !!seismic && ['D', 'E', 'F'].includes(seismic.sdc);
          const allowable = system?.momentFrame && sdcHigh ? limit.limit / rho : limit.limit;
          let drift: FrameLine['drift'] = null;
          if (seismic && d.E > 0) {
            const dxe = analysis.driftPerLb * (d.E / rho);
            const dx = ((system?.Cd ?? 1) * dxe) / Ie;
            drift = { deltaXe: dxe, deltaX: dx, allowable };
            items.push({ id: 'frame-drift', label: 'Story drift Cd delta_xe / Ie (ASCE 7-22 12.8.6, Table 12.12-1)', ratio: dx / allowable, combo: 'E (rho = 1)', detail: `${trimNumber(dx, 3)} in (delta_xe ${trimNumber(dxe, 3)} in, frame analysis) against ${trimNumber(allowable, 2)} in (${limit.ratio} hsx${system?.momentFrame && sdcHigh ? ' / rho, 12.12.1.1' : ''}, Risk Category ${limit.riskCategory})` });
          }
          const governsSeis = d.seismicAsd >= d.windAsd;
          d.governs = d.E <= 0 && d.W <= 0 ? 'none' : governsSeis ? 'seismic' : 'wind';
          if (hasLateral) {
            run.frameLines.push({
              line: l.id,
              name: l.name,
              analysis,
              portalBraceForce: portalBraceForce(h, a, bays),
              brace: { label: braceLabel, force: braceForce, combo },
              items,
              gusset,
              drift,
              windDrift: analysis.driftPerLb * d.W,
              ok: items.every(itemOk),
            });
          }
          run.lateral.push({ line: l, E: d.E, W: d.W, points: analysis.base.map((b) => ({ s: pos[Math.round(b.s / bayWidth)] ?? b.s, h: b.h, v: b.v, kind: 'post' as const })), sillAsLine: false });
          run.bracing.push(...frameBracing(l, pos, h, a, { material, brace: braceGeo, gusset: gussetGeo }));
        }
        return run;
      };
      // The gravity post first, then larger posts until every frame line passes (racking often needs a bigger post).
      let best: { fm: Frames; run: FrameRun; worst: number } | null = null;
      for (const cand of largerPosts(fm, walls)) {
        const run = runWith(cand);
        const postItems = run.frameLines.flatMap((f) => f.items.filter((i) => i.id !== 'beam-frame'));
        const worst = Math.max(0, ...postItems.map((i) => i.ratio));
        if (postItems.every(itemOk)) {
          best = { fm: cand, run, worst };
          break;
        }
        if (!best || worst < best.worst) best = { fm: cand, run, worst };
      }
      const chosenRun = best!.run;
      frameLines.push(...chosenRun.frameLines);
      for (const x of chosenRun.lateral) lateral[x.line.direction].push(x);
      bracing.push(...chosenRun.bracing);
      const gravityPost = fm.post.wood?.label ?? fm.post.steel?.label ?? '';
      framePost = best!.fm.post.wood?.label ?? best!.fm.post.steel?.label ?? '';
      if (framePost !== gravityPost) {
        notes.push(`Posts: the gravity design's ${gravityPost} posts are too light for racking; the frames use ${framePost} posts (${best!.worst > 1 ? 'the closest to passing: none in the list passes' : 'the lightest that passes'}).`);
      }
      notes.push(
        'Knee-braced frames: every post-to-beam corner of every wall line has a 45 degree knee brace (one each side of an interior post). The long walls resist the longitudinal load; the gable end walls are framed the same way (posts at the same spacing, a beam at the eave, knee braces) and resist the transverse load, which the roof diaphragm brings to them. The interior trusses need no knee braces.',
        'Frame model (2D frame solver of this app, per wall line): posts pinned at the base and to the beam, a continuous beam, braces pinned at both ends. The portal method (each brace carries sqrt(2) F h / (2 n a)) is shown as a hand check; the solver gives larger forces in the end braces of multi-bay lines.',
        material === 'steel'
          ? 'Steel: square HSS braces slotted over A36 gusset plates welded to the post and the beam (AISC 360-22). The steel posts and beam are those of the Walls & Beams design.'
          : 'Wood: braces bolted between two 1/4 in steel side plates (gussets) that are bolted to the post and the beam (NDS 2024). The posts and beam are those of the Walls & Beams design.',
      );
      unverified.push(
        material === 'steel'
          ? 'Steel posts are checked as sway columns with K = 2.0 in the wall plane over the post below the knee (AISC Commentary Table C-A-7.1 case f) and B2 from the frame drift; the gusset buckling length (2 in clearance, K = 1.2) is an assumption, not a code value.'
          : 'Wood posts are checked as sway columns with Ke = 2.4 over the post below the knee (NDS Appendix G Table G1, recalled: not verified online).',
      );
    }
  }

  // Diaphragm: unit shear at the supporting lines.
  const diaphragm: DiaphragmCheck[] = [];
  if (hasLateral) {
    const roofG = getLumber(walls.stud.lumber).G ?? 0.42;
    const sg = specificGravityFactor(roofG);
    for (const dir of DIRECTIONS) {
      const f = forces[dir];
      const span = dir === 'transverse' ? g.length : g.span;
      const depth = dir === 'transverse' ? g.span : g.length;
      const depthFt = depth / 12;
      const vSeis = (0.7 * f.Fpx) / 2 / depthFt;
      const vWind = (0.6 * f.windDiaphragm) / 2 / depthFt;
      const loadCase = dir === 'transverse' ? 1 : 3;
      const options = DIAPHRAGM_NAILING.filter((n) => n.blocked === (lat.diaphragm === 'blocked'));
      const evalN = (n: (typeof DIAPHRAGM_NAILING)[number]) => {
        const v = (loadCase === 1 ? n.vCase1 : n.vOther) * sg;
        return { n, v, rS: vSeis / (v / ASD_SEISMIC), rW: vWind / (v / ASD_WIND) };
      };
      const evals = options.map(evalN);
      const pick = evals.find((e) => e.rS <= 1 + 1e-9 && e.rW <= 1 + 1e-9) ?? evals[evals.length - 1]!;
      const aspect = span / depth;
      const aspectLimit = lat.diaphragm === 'blocked' ? DIAPHRAGM_ASPECT.blocked : DIAPHRAGM_ASPECT.unblocked;
      const items: DiaphragmCheck['items'] = [];
      if (f.Fpx > 0) items.push({ id: 'dia-seismic', label: 'Roof diaphragm unit shear, seismic (SDPWS 4.2, v / 2.8)', ratio: pick.rS, combo: '0.7 Fpx', detail: `${trimNumber(vSeis, 0)} plf (Fpx ${lb(f.Fpx)}, half to each end over ${trimNumber(depthFt, 1)} ft) against ${trimNumber(pick.v / ASD_SEISMIC, 0)} plf` });
      if (f.windDiaphragm > 0) items.push({ id: 'dia-wind', label: 'Roof diaphragm unit shear, wind (SDPWS 4.2, v / 2.0)', ratio: pick.rW, combo: '0.6 W', detail: `${trimNumber(vWind, 0)} plf against ${trimNumber(pick.v / ASD_WIND, 0)} plf` });
      items.push({ id: 'dia-aspect', label: 'Diaphragm aspect ratio L / W (SDPWS Table 4.2.4)', ratio: aspect / aspectLimit, detail: `${trimNumber(aspect, 2)} against ${aspectLimit}:1 (${lat.diaphragm})` });
      diaphragm.push({ direction: dir, span, depth, vSeismic: vSeis, vWind, loadCase, nailing: `7/16 in sheathing, ${pick.n.label}`, vNominal: pick.v, allowableSeismic: pick.v / ASD_SEISMIC, allowableWind: pick.v / ASD_WIND, aspect, aspectLimit, items, ok: items.every(itemOk) });
    }
    notes.push(
      `Roof diaphragm: flexible (ASCE 7-22 12.3.1.1, light-frame wood), each wall line takes half the diaphragm force in its direction (tributary area). 7/16 in sheathing with 8d common nails on 2x framing, ${lat.diaphragm} (SDPWS 2021 Tables 4.2A / 4.2C, load case 1 for the transverse direction and 3 for the longitudinal, with the panels' long edges across the trusses). Seismic: Fpx = V within 0.2 to 0.4 SDS Ie W (12.10.1.1), rho = 1.`,
    );
  }

  // Wind base shear not delivered by the diaphragm goes into the walls facing the wind.
  const windRemainder = Object.fromEntries(DIRECTIONS.map((d) => [d, Math.max(0, forces[d].windBase - forces[d].windDiaphragm)])) as Record<LateralDirection, number>;
  const reactions = baseReactions({ g, lines, gravity, interior, upliftPlf, posts: postPos, lateral, windRemainder });

  // Response summary.
  const computed: Record<LateralDirection, number> = { transverse: 0, longitudinal: 0 };
  const driftIn: Record<LateralDirection, number> = { transverse: 0, longitudinal: 0 };
  for (const dir of DIRECTIONS) {
    const ls = linesOf(lines, dir);
    let K = 0;
    for (const l of ls) {
      const d = demandOf(l.id);
      const sw = shearWalls.find((s) => s.line === l.id);
      const fr = frameLines.find((f) => f.line === l.id);
      if (sw?.drift && sw.drift.deltaXe > 0) K += d.E / forces[dir].rho / sw.drift.deltaXe;
      else if (fr && fr.analysis.driftPerLb > 0) K += 1 / fr.analysis.driftPerLb;
      const dx = sw?.drift?.deltaX ?? fr?.drift?.deltaX ?? (sw?.windDrift ?? fr?.windDrift ?? 0);
      driftIn[dir] = Math.max(driftIn[dir], dx);
    }
    if (seismic && K > 0) computed[dir] = 2 * Math.PI * Math.sqrt(seismic.weight / (K * G_ACC));
  }
  const response = {
    periodS: Math.max(forces.transverse.T, forces.longitudinal.T),
    computedPeriodS: computed,
    driftIn,
    source: seismic ? ('seismic' as const) : wind ? ('wind' as const) : ('none' as const),
  };

  // Notes on the loads.
  if (seismic && system) {
    for (const dir of DIRECTIONS) {
      const f = forces[dir];
      notes.push(`Seismic, ${dir}: Ta ${f.T.toFixed(3)} s, Cs ${f.Cs.toFixed(4)}${seismic.sdc === 'A' ? ' (SDC A: 0.01 W, 1.4.2)' : ''}, V = Cs W = ${lb(f.V)} (W ${lb(seismic.weight)}). ${f.rhoReason}`);
    }
    if (!system.permitted) notes.push(`NOT PERMITTED: ${system.permission}`);
    notes.push(`Omega0 = ${system.Omega0} applies to collectors and their connections in SDC C to F (12.10.2.1)${system.Omega0 >= 2.5 ? '; ASCE 7-22 Table 12.2-1 footnote b allows subtracting 1/2 with a flexible diaphragm (not taken)' : ''}.`);
  }
  if (wind) notes.push(`Wind: ${lb(wind.diaphragm.transverse)} transverse and ${lb(wind.diaphragm.longitudinal)} longitudinal on the roof diaphragm (nominal W, ASD 0.6 W); base shear ${lb(wind.baseShear.transverse)} and ${lb(wind.baseShear.longitudinal)}.`);
  if (!hasLateral) notes.push('No wind or seismic demand: only the gravity reactions are given.');
  unverified.push(
    'ASCE 7-22 Table 12.2-1 rows were checked against ASCE 7-05 and ASCE 7-16 transcriptions and secondary ASCE 7-22 sources; the 7-22 table text itself was not available (the timber-frame row is not confirmed for 7-22).',
    'SDPWS 2021 Table 4.3A nominal values and Ga were taken from the SDPWS 2015 table (Column B = the 2021 single nominal value) and cross-checked with a transcription of the 2021 table; the 2021 standard text was not available.',
  );

  const allItems = [...shearWalls.flatMap((s) => s.items), ...frameLines.flatMap((f) => f.items), ...diaphragm.flatMap((d) => d.items)];
  const checksOk = allItems.every(itemOk) && (frames ? !hasLateral || frameLines.length > 0 : true);
  const ok = checksOk && (system ? system.permitted : true);
  const holdDowns = shearWalls.flatMap((s) => s.holdDowns);
  const summary = !hasLateral
    ? 'No wind or seismic loads yet: nothing to check.'
    : summaryText(ok, frames, shearWalls, frameLines, system, allItems);
  return {
    wallSystem: g.wallSystem,
    material,
    kind: frames ? 'knee-braced-frames' : 'shear-walls',
    system,
    forces,
    lines,
    demand: demands,
    shearWalls,
    frames: frameLines,
    diaphragm,
    framePost: framePost || null,
    holdDowns,
    baseReactions: reactions.merged,
    reactionsByDirection: reactions.byDirection,
    bracing,
    response,
    notes,
    unverified,
    ok,
    summary,
  };
}

function summaryText(ok: boolean, frames: boolean, sw: ShearWallLine[], fl: FrameLine[], system: LateralDesign['system'], items: { ratio: number; label: string }[]): string {
  const worst = items.reduce<{ ratio: number; label: string } | null>((a, b) => (!a || b.ratio > a.ratio ? b : a), null);
  const pct = worst ? `${Number.isFinite(worst.ratio) ? Math.round(worst.ratio * 100) : 'over 999'}%` : '';
  const sys = system ? ` ${system.row} R ${system.R}.` : '';
  if (system && !system.permitted) return `The seismic system is not permitted here: ${system.permission}`;
  if (frames) {
    const b = fl[0];
    return ok
      ? `Knee-braced frames pass (${pct}, governed by: ${worst?.label ?? ''}); braces ${b?.brace.label ?? ''}.${sys}`
      : `Knee-braced frames fail: ${worst?.label ?? ''} at ${pct}.${sys}`;
  }
  const nail = Math.min(...sw.map((s) => s.nailSpacing));
  return ok
    ? `Shear walls pass with edge nails at ${nail} in (${pct}, governed by: ${worst?.label ?? ''}).${sys}`
    : `Shear walls fail: ${worst?.label ?? ''} at ${pct}.${sw.some((s) => s.minimumNailSpacing === null) ? ' No nailing in the table passes; use thicker sheathing, longer walls or fewer openings.' : ''}${sys}`;
}
