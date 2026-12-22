// utils/lieuxMigrations.ts
// =================================================================
// MIGRATIONS ET OPÉRATIONS STRUCTURELLES SUR LES LIEUX (extrait de store.ts)
// -----------------------------------------------------------------
// Fonctions sur l'arbre des lieux appelées par le store au démarrage, à
// l'import ou depuis une action terrain. Elles MUTENT les lieux reçus et
// n'écrivent jamais elles-mêmes dans `db.lieux` : l'écriture reste celle
// du store, via sa file unique. Seuls les journaux de migration
// (log*) écrivent dans `db.events`, en best-effort comme avant.
// Toutes additives et idempotentes ; ré-exportées par store.ts.
// =================================================================

import { Lieu, AuditModule, AuditModuleType, Station, DAT, AdhesiveStatus, Pr, Equipment, EquipmentType, ECA, PMRFloorAdhesiveData, FloorAdhesiveStatus, ModeData, CognitivePictogramData, PrZone, SignageReference, PlanQuartierData, PlanQuartierOccurrence, PlanQuartierStatus, MetroLine } from '../types';
import { db } from '../db';
import { generateInitialLieuxDataAsync, TRAM_DIRECTION_MEETT, TRAM_DIRECTION_PDJ, TRAM_SINGLE_DIRECTION_DATS, PMR_FLOOR_EXTRA_ACCESS_POINTS, PMR_FLOOR_REMOVED_ACCESS_POINTS, createSpecificPmrFloorAdhesiveModule } from '../data/builder';
import { LINE_A_STATIONS, LINE_B_STATIONS } from '../data/stations';
import { STATION_EQUIPMENT_DIMENSIONS } from '../data/signaletique_config';
import { getEquipmentAdhesives, isDatAdhesiveInScope } from '../data/adhesives';
import { buildSignageReferencesSeed } from '../data/signage_seed';
import { PLAN_QUARTIER_INITIAL_INVENTORY, PLAN_QUARTIER_INITIAL_STATUS } from '../data/planQuartierInitialInventory';
import { v4 as uuidv4 } from 'uuid';
import { ARENES_COGNITIVE_ACCESS_NAMES, ARENES_LEGACY_COGNITIVE_ACCESS_NAME, COGNITIVE_ACCESS_NAME_RENAMES } from '../data/cognitive_pictograms';
import { isPmrEcaType, ECA_DEFINITIONS } from '../data/eca_data';
import { confirmedSourceTemplate, EcaAlignmentEntry, EcaCarryOverResult } from './ecaFieldCorrection';
import { logEvent } from './eventLog';
import { LINE_B_EXTENSION_LIEUX } from '../data/lineBExtension';

// Helper to reset adhesive statuses for a given set of adhesives
export const createInitialAdhesiveStatus = (adhesives: any[]): { [key: string]: AdhesiveStatus } => {
    return adhesives.reduce((acc, ad) => ({ ...acc, [ad.id]: AdhesiveStatus.NotChecked }), {});
};

/**
 * Renommages de station : met à jour les noms déjà enregistrés sur
 * l'appareil (le registre ne s'applique qu'à une base neuve). Seuls les
 * libellés égaux à l'ancien nom changent — identifiants (lieu, modules,
 * stations) et toute autre donnée restent intacts. Idempotente : appelée
 * à chaque démarrage, sans effet une fois les noms corrigés.
 * Mute `lieux` en place ; retourne true si quelque chose a été écrit.
 */
const STATION_RENAMES: ReadonlyArray<{ from: string; to: string }> = [
    // PTC, sta-b-21 : « Parc du Canal » est le nom définitif. Un appareil passé
    // par le nom provisoire « Parc Technologique du Canal » revient au nom définitif.
    { from: 'Parc Technologique du Canal', to: 'Parc du Canal' },
];

export const migrateStationRenames = (lieux: Lieu[]): boolean => {
    let changed = false;
    for (const { from, to } of STATION_RENAMES) {
        const rename = <T extends object>(obj: T | undefined, key: keyof T) => {
            if (obj && obj[key] === from) { (obj as any)[key] = to; changed = true; }
        };
        for (const lieu of lieux) {
            rename(lieu, 'name');
            for (const module of lieu.modules) {
                const data = module.data as any;
                rename(data, 'name');
                rename(data, 'stationName');
                for (const station of data?.stations ?? []) {
                    rename(station, 'name');
                    rename(station, 'lieuName');
                }
            }
        }
    }
    return changed;
};

/**
 * Périmètre des adhésifs DAT par ligne (isDatAdhesiveInScope) : sur une base
 * existante, un DAT peut encore porter des emplacements qui ne le concernent
 * pas — ad10 / ad11 sur les DAT métro et Téléo, ou tout adhésif du réseau sur
 * les DAT de l'Aéroport Express (référentiel propre en attente). Ils sont
 * retirés tant qu'ils n'ont jamais été contrôlés ; un constat déjà saisi n'est
 * jamais effacé (il reste visible, mais hors inventaire et patrimoine).
 * Idempotente.
 * Mute `lieux` en place ; retourne true si quelque chose a été écrit.
 */
export const migrateDatAdhesiveScope = (lieux: Lieu[]): boolean => {
    let changed = false;
    for (const lieu of lieux) {
        for (const module of lieu.modules) {
            if (module.type !== AuditModuleType.DAT) continue;
            for (const station of (module.data as ModeData).stations ?? []) {
                for (const direction of station.directions ?? []) {
                    for (const dat of direction.dats ?? []) {
                        for (const id of Object.keys(dat.adhesives ?? {})) {
                            if (isDatAdhesiveInScope(id, module.line)) continue;
                            if (dat.adhesives[id] === AdhesiveStatus.NotChecked) {
                                delete dat.adhesives[id];
                                changed = true;
                            }
                        }
                    }
                }
            }
        }
    }
    return changed;
};

/**
 * Adhésifs PMR au sol des accès sans valideur PMR (PMR_FLOOR_EXTRA_ACCESS_POINTS :
 * accès principal d'Esquirol). Sur une base existante, la
 * station n'a qu'un module générique « Adhésifs PMR au Sol », issu du
 * valideur PMR de l'entrée ascenseur : il est renommé avec cet accès
 * (même objet : identifiant, statut, photos et commentaire conservés) et
 * l'implantation manquante est ajoutée, vierge. Idempotente.
 * Mute `lieux` en place ; retourne true si quelque chose a été écrit.
 */
export const migratePmrFloorExtraAccessPoints = (lieux: Lieu[]): boolean => {
    let changed = false;
    for (const [code, extraAccessPoints] of Object.entries(PMR_FLOOR_EXTRA_ACCESS_POINTS)) {
        const station = [...LINE_A_STATIONS, ...LINE_B_STATIONS].find(s => s.code === code);
        if (!station) continue;
        const ecaAccessPoints = [...new Set((ECA_DEFINITIONS[code] ?? []).filter(t => isPmrEcaType(t.type)).map(t => t.accessPoint))];
        for (const lieu of lieux) {
            const pmrModules = lieu.modules.filter(m =>
                m.type === AuditModuleType.PMR_FLOOR_ADHESIVE && (m.data as PMRFloorAdhesiveData).stationCode === code);
            if (pmrModules.length === 0) continue;
            const generic = pmrModules.find(m => m.name === 'Adhésifs PMR au Sol');
            if (generic && ecaAccessPoints.length === 1) {
                generic.name = `Adhésifs PMR au Sol (${ecaAccessPoints[0]})`;
                changed = true;
            }
            for (const accessPoint of extraAccessPoints) {
                const name = `Adhésifs PMR au Sol (${accessPoint})`;
                if (lieu.modules.some(m => m.type === AuditModuleType.PMR_FLOOR_ADHESIVE && m.name === name
                    && (m.data as PMRFloorAdhesiveData).stationCode === code)) continue;
                const line = pmrModules[0].line as MetroLine;
                lieu.modules.push(createSpecificPmrFloorAdhesiveModule(name, station, line));
                changed = true;
            }
        }
    }
    return changed;
};

/**
 * Stations T1 dont les deux DAT sont du même côté (TRAM_SINGLE_DIRECTION_DATS :
 * Arènes côté MEETT ; Aéroconstellation et MEETT côté Palais de Justice).
 * Sur une base existante, les DAT de l'autre direction rejoignent la bonne
 * (mêmes objets : identifiants, statuts et commentaires conservés), triés
 * par nom, puis la direction vide est retirée. Idempotente.
 * Mute `lieux` en place ; retourne true si quelque chose a été écrit.
 */
export const migrateTramSingleDirectionDats = (lieux: Lieu[]): boolean => {
    let changed = false;
    for (const lieu of lieux) {
        for (const module of lieu.modules) {
            if (module.type !== AuditModuleType.DAT || module.line !== 'TRAM') continue;
            for (const station of (module.data as ModeData).stations ?? []) {
                const targetName = TRAM_SINGLE_DIRECTION_DATS[station.code ?? ''];
                if (!targetName) continue;
                const directions = station.directions ?? [];
                const target = directions.find(d => d.name === targetName);
                const others = directions.filter(d => d !== target && (d.name === TRAM_DIRECTION_MEETT || d.name === TRAM_DIRECTION_PDJ));
                if (!target || others.length === 0) continue;
                target.dats = [...target.dats, ...others.flatMap(d => d.dats)].sort((a, b) => a.name.localeCompare(b.name));
                station.directions = directions.filter(d => !others.includes(d));
                changed = true;
            }
        }
    }
    return changed;
};

/** Conflit entre l'inventaire connu et les données déjà présentes : jamais
 *  résolu automatiquement, journalisé (cf. logPlanQuartierSeedReport). */
export interface PlanQuartierSeedConflict {
    id: string;          // clé stable (déduplication du journal)
    stationName: string;
    line: string;
    summary: string;
}
export interface PlanQuartierSeedReport { conflicts: PlanQuartierSeedConflict[]; }

/** Un exemplaire est « vierge » tant qu'aucun constat, commentaire, mesure,
 *  photo ou historique n'existe — même règle que le retrait manuel du store. */
const isBlankPdqOccurrence = (o: PlanQuartierOccurrence): boolean =>
    o.status === AdhesiveStatus.NotChecked && !o.comment && !o.measuredDimensions
    && (!o.photos || o.photos.length === 0) && (o.previousConstats ?? []).length === 0;

const pdqModulesOf = (lieux: Lieu[], line: string, stationName: string) =>
    lieux.flatMap(l => l.modules).filter(m =>
        m.type === AuditModuleType.PLAN_QUARTIER && m.line === line && (m.data as PlanQuartierData).stationName === stationName);

const addMarker = (data: PlanQuartierData, marker: string): boolean => {
    data.seedMarkers = data.seedMarkers ?? [];
    if (data.seedMarkers.includes(marker)) return false;
    data.seedMarkers.push(marker);
    return true;
};

/**
 * Correction d'inventaire — Bagatelle (confirmé par le responsable métier) :
 * 3 plans 78×100 plastifiés (2 sur totem, 1 sur caisson d'ascenseur). La
 * correction précédente (PR #221, marqueur `fix:bagatelle-2-plans`) avait
 * ramené ce nombre à 2 sur une information erronée : elle avait retiré un
 * totem VIERGE (aucun constat, commentaire, photo ni historique — rien à
 * préserver) et rendu « support à confirmer » le totem restant.
 *
 * Rétablit, une seule fois par base (marqueur `fix:bagatelle-3-plans`) :
 *  - le plan sans support (placeholder de la correction précédente) redevient
 *    « totem » ; ses constats / photos / historiques / identifiant sont conservés ;
 *  - le totem manquant est recréé (nouvel exemplaire Non contrôlé) — jamais de
 *    quatrième plan : on complète seulement jusqu'à 2 totems ;
 *  - emplacement vierge → direction (Basso Cambo / Balma-Gramont) ; une
 *    saisie terrain n'est jamais écrasée ;
 *  - les clés de semis des 3 plans sont réalignées sur l'inventaire (ordre
 *    totem, ascenseur, totem) pour que le semis ne recrée rien.
 * Un module sans aucun plan 78×100 n'est pas touché (suppression volontaire
 * ou station vide : le semis normal décide). Mute `lieux`.
 */
export const PDQ_FIX_BAGATELLE = 'fix:bagatelle-3-plans';
const PDQ_FIX_BAGATELLE_PREVIOUS = 'fix:bagatelle-2-plans';
const BAGATELLE_PLACEHOLDER = 'Support à confirmer sur le terrain';
const BAGATELLE_PLACEHOLDER_COMMENT = 'Plan classique — rattachement au support non confirmé';
const applyBagatelleInventoryFix = (lieux: Lieu[]): boolean => {
    let changed = false;
    const keyOf = (rank: number) => `A|Bagatelle|pdq-78x100#${rank}`;
    for (const module of pdqModulesOf(lieux, 'A', 'Bagatelle')) {
        const data = module.data as PlanQuartierData;
        if (data.seedMarkers?.includes(PDQ_FIX_BAGATELLE)) continue;
        const now = new Date().toISOString();
        const pool = data.occurrences.filter(o => o.modelId === 'pdq-78x100' && o.implantationContext !== 'pr-caisse-auto');
        if (pool.length > 0) {
            const asc = pool.filter(o => o.implantationContext === 'ascenseur-exterieur');
            let totems = pool.filter(o => o.implantationContext === 'totem');
            // Placeholder laissé par la correction précédente → redevient totem (même occurrence).
            for (const o of pool.filter(o => !o.implantationContext && (o.location === BAGATELLE_PLACEHOLDER) && totems.length < 2)) {
                o.implantationContext = 'totem';
                o.location = undefined;
                if (o.comment === BAGATELLE_PLACEHOLDER_COMMENT) delete o.comment;
                totems.push(o);
            }
            // Totem manquant (retiré par la correction précédente) : recréé.
            const hadPrevious = data.seedMarkers?.includes(PDQ_FIX_BAGATELLE_PREVIOUS);
            if (totems.length === 1 && hadPrevious && asc.length <= 1) {
                const created: PlanQuartierOccurrence = {
                    id: uuidv4(), modelId: 'pdq-78x100', status: PLAN_QUARTIER_INITIAL_STATUS,
                    implantationContext: 'totem', constatedAt: now, discoveredAt: now,
                };
                data.occurrences.push(created);
                totems.push(created);
            }
            // Directions : seulement sur un emplacement encore vierge / générique.
            const generic = (o: PlanQuartierOccurrence) => !o.location || o.location === 'Totem';
            const dirs = ['Totem — vers Basso Cambo', 'Totem — vers Balma-Gramont'];
            const taken = new Set(totems.map(o => o.location).filter(l => dirs.includes(l ?? '')));
            for (const o of totems) {
                if (!generic(o)) continue;
                const d = dirs.find(x => !taken.has(x));
                if (d) { o.location = d; taken.add(d); }
            }
            for (const o of [...totems, ...asc]) if (!o.comment) o.comment = o.implantationContext === 'totem' ? 'Plastifié · rue Henri Desbals' : 'Plastifié · rue Henri Desbals (caisson d\'ascenseur)';
            // Clés de semis alignées sur l'inventaire (totem, ascenseur, totem) + emplacements consignés.
            const ordered = [totems[0], asc[0], totems[1]];
            ordered.forEach((o, i) => { if (o) { o.seedKey = keyOf(i); addMarker(data, `slot:${keyOf(i)}`); } });
            for (const o of data.occurrences) if (o.seedKey && o.modelId === 'pdq-78x100' && !ordered.includes(o) && o.seedKey.startsWith('A|Bagatelle')) delete o.seedKey;
            changed = true;
        }
        addMarker(data, PDQ_FIX_BAGATELLE);
        changed = true;
    }
    return changed;
};

/**
 * La Vache (B) — confirmé : les 2 plans 78×100 sont sur des TOTEMS situés dans
 * les édicules (les bases semées avant cette confirmation n'ont aucun support
 * technique). Une seule fois par base (marqueur `fix:la-vache-totem`) : le
 * support `totem` est renseigné sur les deux occurrences EXISTANTES, repérées
 * par leur édicule ; localisation, commentaire, identifiants, constats, photos
 * et historiques sont conservés. Aucune occurrence créée ni supprimée. Mute `lieux`.
 */
export const PDQ_FIX_LA_VACHE = 'fix:la-vache-totem';
const applyLaVacheTotemFix = (lieux: Lieu[]): boolean => {
    let changed = false;
    for (const module of pdqModulesOf(lieux, 'B', 'La Vache')) {
        const data = module.data as PlanQuartierData;
        if (data.seedMarkers?.includes(PDQ_FIX_LA_VACHE)) continue;
        for (const o of data.occurrences) {
            if (o.modelId === 'pdq-78x100' && !o.implantationContext && /édicule/i.test(o.location ?? '')) {
                o.implantationContext = 'totem';
                if (!/^Totem/i.test(o.location ?? '')) o.location = `Totem — ${(o.location ?? '').replace(/^É/, 'é')}`;
            }
        }
        addMarker(data, PDQ_FIX_LA_VACHE);
        changed = true;
    }
    return changed;
};

/** Lignes dont le semis est piloté par le registre (seedKey / seedMarkers). */
const PDQ_SEEDED_LINES: ReadonlySet<string> = new Set(['A', 'B', 'C']);

/** Semis historique, sans registre : lignes hors A/B/C (Tram, Téléo, LAE). Comportement
 *  strictement inchangé — le terrain fait foi dès qu'un constat existe, rien n'est supprimé. */
const seedGroupWithoutRegistry = (
    lieux: Lieu[],
    group: { line: string; stationName: string; modelId: string; specs: Pick<PlanQuartierOccurrence, 'comment' | 'location' | 'measuredDimensions' | 'implantationContext'>[] },
    now: string,
): boolean => {
    let changed = false;
    const module = pdqModulesOf(lieux, group.line, group.stationName)[0];
    if (!module) return false;
    const pdqData = module.data as PlanQuartierData;
    const existing = pdqData.occurrences.filter(o => o.modelId === group.modelId);
    const create = (spec: typeof group.specs[number]) => pdqData.occurrences.push({
        id: uuidv4(), modelId: group.modelId, status: PLAN_QUARTIER_INITIAL_STATUS,
        comment: spec.comment, location: spec.location, measuredDimensions: spec.measuredDimensions,
        ...(spec.implantationContext ? { implantationContext: spec.implantationContext } : {}),
        constatedAt: now, discoveredAt: now,
    });
    if (existing.length === 0) { group.specs.forEach(create); return group.specs.length > 0; }
    const constatedByField = existing.some(o => o.status !== PLAN_QUARTIER_INITIAL_STATUS || (o.previousConstats?.length ?? 0) > 0);
    if (constatedByField || existing.length > group.specs.length) return false;
    group.specs.forEach((spec, i) => {
        const occ = existing[i];
        if (!occ) { create(spec); changed = true; return; }
        if (occ.location !== spec.location) { occ.location = spec.location; changed = true; }
        if (spec.implantationContext && occ.implantationContext !== spec.implantationContext) { occ.implantationContext = spec.implantationContext; changed = true; }
        if (occ.measuredDimensions !== spec.measuredDimensions) { occ.measuredDimensions = spec.measuredDimensions; changed = true; }
        if (!occ.comment && spec.comment) { occ.comment = spec.comment; changed = true; }
    });
    return changed;
};

/**
 * Réconcilie le premier recensement connu des Plans de quartier
 * (data/planQuartierInitialInventory.ts) avec les modules PLAN_QUARTIER.
 * Occurrences RÉELLES (cataloguées, modelId renseigné) : l'inventaire
 * vient de l'exploitant, pas d'un relevé terrain — d'où le statut Non
 * contrôlé, jamais un OK inventé.
 *
 * Appelée à CHAQUE démarrage, sur les deux chemins d'init (base neuve et
 * base existante) et après un import ; sûre à répéter.
 *
 * Chaque emplacement de l'inventaire a une clé stable (ligne|station|modèle#rang)
 * portée par l'exemplaire semé (`seedKey`) et consignée dans le registre du
 * module (`seedMarkers`) :
 *
 *  - emplacement jamais semé → l'exemplaire est créé (ou, si la base antérieure
 *    en porte déjà un équivalent non rattaché, celui-ci est ADOPTÉ — jamais de
 *    doublon) ;
 *  - emplacement déjà semé dont l'exemplaire a disparu → SUPPRESSION VOLONTAIRE :
 *    jamais recréé ;
 *  - station à inventaire CONFIRMÉ exhaustif (`inventoryConfirmedAt`) ou
 *    CONTRÔLÉE sans plan (`lastCheckedAt`, aucun exemplaire) : rien n'est créé,
 *    le conflit avec l'inventaire est signalé au journal ;
 *  - exemplaire issu de l'inventaire et jamais constaté : son implantation reste
 *    alignée sur l'inventaire uniquement tant qu'elle est vide (ou, une seule
 *    fois, à la reprise d'une base antérieure au registre) — une saisie
 *    manuelle n'est jamais écrasée ;
 *  - dès qu'un constat existe, l'exemplaire n'est plus touché, et aucun
 *    exemplaire n'est jamais supprimé.
 *
 * Mute `lieux` en place ; retourne true si quelque chose a été écrit.
 */
export const seedPlanQuartierInitialInventory = (lieux: Lieu[], report?: PlanQuartierSeedReport): boolean => {
    const now = new Date().toISOString();
    let changed = false;
    if (applyBagatelleInventoryFix(lieux)) changed = true;
    if (applyLaVacheTotemFix(lieux)) changed = true;

    type OccurrenceSpec = Pick<PlanQuartierOccurrence, 'comment' | 'location' | 'measuredDimensions' | 'implantationContext'> & { key: string };
    const groups = new Map<string, { line: string; stationName: string; modelId: string; specs: OccurrenceSpec[] }>();
    for (const entry of PLAN_QUARTIER_INITIAL_INVENTORY) {
        const gk = `${entry.line}|${entry.stationName}|${entry.modelId}`;
        const group = groups.get(gk) ?? { line: entry.line, stationName: entry.stationName, modelId: entry.modelId, specs: [] };
        for (let i = 0; i < entry.quantity; i++) {
            group.specs.push({ key: `${gk}#${group.specs.length}`, comment: entry.comment, location: entry.location, measuredDimensions: entry.measuredDimensions, implantationContext: entry.implantationContext });
        }
        groups.set(gk, group);
    }

    const legacyRun = new Set<PlanQuartierData>();
    for (const m of lieux.flatMap(l => l.modules)) {
        if (m.type !== AuditModuleType.PLAN_QUARTIER || !PDQ_SEEDED_LINES.has(m.line as string)) continue;
        const d = m.data as PlanQuartierData;
        if (d.seedMarkers === undefined) legacyRun.add(d);
    }

    for (const group of groups.values()) {
        if (!PDQ_SEEDED_LINES.has(group.line)) {
            // Tram / Téléo / LAE (hors périmètre de ce chantier) : comportement
            // historique inchangé, aucun marqueur ajouté à leurs modules.
            if (seedGroupWithoutRegistry(lieux, group, now)) changed = true;
            continue;
        }
        const module = pdqModulesOf(lieux, group.line, group.stationName)[0];
        if (!module) continue; // station inconnue du registre — ignorée, jamais inventée
        const data = module.data as PlanQuartierData;
        const legacy = legacyRun.has(data);
        // Aucune création automatique dans une station dont l'inventaire est confirmé
        // exhaustif, ni dans une station vide déjà « contrôlée » (ancienne action) :
        // le conflit est signalé, jamais résolu en silence. Prudence uniquement —
        // `lastCheckedAt` n'établit jamais une absence physique.
        const inventoryConfirmed = !!data.inventoryConfirmedAt;
        const controlledEmpty = inventoryConfirmed || (!!data.lastCheckedAt && data.occurrences.length === 0);

        // Le terrain fait foi : dès qu'un exemplaire de ce modèle, non issu du
        // semis, porte un constat — ou qu'il y en a plus que l'inventaire n'en
        // connaît — le groupe n'est plus touché (ni aligné, ni complété) ; ses
        // emplacements sont consignés comme traités pour ne jamais être recréés.
        const unowned = data.occurrences.filter(o => o.modelId === group.modelId && !o.seedKey && o.implantationContext !== 'pr-caisse-auto');
        const pendingSpecs = group.specs.filter(sp => !data.seedMarkers?.includes(`slot:${sp.key}`) && !data.occurrences.some(o => o.seedKey === sp.key));
        if (pendingSpecs.length > 0 && unowned.length > 0 && (unowned.some(o => !isBlankPdqOccurrence(o)) || unowned.length > pendingSpecs.length)) {
            for (const sp of pendingSpecs) addMarker(data, `slot:${sp.key}`);
            changed = true;
            continue;
        }

        for (const spec of group.specs) {
            const slot = `slot:${spec.key}`;
            const owned = data.occurrences.find(o => o.seedKey === spec.key);
            if (owned) {
                // Alignement : seulement un exemplaire vierge, jamais une saisie.
                if (isBlankPdqOccurrence(owned)) {
                    const first = legacy || !owned.location;
                    if (first && spec.location && owned.location !== spec.location) { owned.location = spec.location; changed = true; }
                    if (spec.implantationContext && owned.implantationContext !== spec.implantationContext && (legacy || !owned.implantationContext)) { owned.implantationContext = spec.implantationContext; changed = true; }
                    if (owned.measuredDimensions !== spec.measuredDimensions && legacy) { owned.measuredDimensions = spec.measuredDimensions; changed = true; }
                }
                if (!owned.comment && spec.comment) { owned.comment = spec.comment; changed = true; }
                if (addMarker(data, slot)) changed = true;
                continue;
            }
            if (data.seedMarkers?.includes(slot)) continue; // supprimé volontairement

            // Exemplaire équivalent déjà présent, non rattaché (base antérieure) : adopté.
            const candidates = data.occurrences.filter(o => o.modelId === group.modelId && !o.seedKey && o.implantationContext !== 'pr-caisse-auto');
            const candidate = candidates.find(o => (o.implantationContext ?? '') === (spec.implantationContext ?? '') && (o.location ?? '') === (spec.location ?? ''))
                ?? candidates.find(o => (o.implantationContext ?? '') === (spec.implantationContext ?? ''))
                ?? (legacy ? candidates[0] : undefined);
            if (candidate) {
                candidate.seedKey = spec.key;
                if (isBlankPdqOccurrence(candidate) && (legacy || !candidate.location)) {
                    if (spec.location && candidate.location !== spec.location) candidate.location = spec.location;
                    if (spec.implantationContext && candidate.implantationContext !== spec.implantationContext) candidate.implantationContext = spec.implantationContext;
                    if (legacy) candidate.measuredDimensions = spec.measuredDimensions;
                }
                if (!candidate.comment && spec.comment) candidate.comment = spec.comment;
                addMarker(data, slot);
                changed = true;
                continue;
            }

            if (controlledEmpty) {
                report?.conflicts.push({
                    id: `controlee-${spec.key}`, stationName: group.stationName, line: group.line,
                    summary: `${group.stationName} (ligne ${group.line}) : inventaire confirmé ou station contrôlée sans ce plan de quartier, alors que l'inventaire connu en référence un — non ajouté, à vérifier sur le terrain.`,
                });
                continue;
            }
            data.occurrences.push({
                id: uuidv4(),
                modelId: group.modelId,
                status: PLAN_QUARTIER_INITIAL_STATUS,
                comment: spec.comment,
                location: spec.location,
                measuredDimensions: spec.measuredDimensions,
                ...(spec.implantationContext ? { implantationContext: spec.implantationContext } : {}),
                constatedAt: now,
                discoveredAt: now,
                seedKey: spec.key,
            });
            addMarker(data, slot);
            changed = true;
        }
    }

    // Tout module traité par le semis versionné porte désormais un registre
    // (même vide) : une saisie manuelle ultérieure n'est jamais prise pour
    // un exemplaire de base antérieure.
    for (const d of legacyRun) { if (d.seedMarkers === undefined) { d.seedMarkers = []; changed = true; } }
    return changed;
};

/** Journalise (une seule fois par conflit) les conflits relevés par le semis. */
export const logPlanQuartierSeedReport = async (report: PlanQuartierSeedReport): Promise<void> => {
    if (report.conflicts.length === 0) return;
    const known = new Set((await db.events.toArray()).map(e => e.entityId));
    for (const c of report.conflicts) {
        const entityId = `pdq-seed-${c.id}`;
        if (known.has(entityId)) continue;
        known.add(entityId);
        await logEvent({ type: 'DATA_MIGRATION', entityType: 'planQuartier', entityId, entityLabel: c.stationName, summary: c.summary });
    }
};

/** Plans de quartier des vitrines d'agence commerciale : vitrophanie
 *  (adhésif sur la vitrine, impression recto verso, plastification), et non
 *  l'adhésif simple sous lequel ils avaient été semés. Reclassement SUR
 *  PLACE du seul modelId : même occurrence (id, statut, historique,
 *  commentaire, photos), aucune création ni suppression. Limité aux 4
 *  agences et à l'emplacement « Agence commerciale » ; idempotent. Appelé
 *  avant le semis de l'inventaire (sinon celui-ci ajouterait un doublon). */
export const PDQ_AGENCE_VITROPHANIE_MODEL_ID = 'pdq-vitrophanie';
const PDQ_AGENCE_STATIONS = new Set(['A|Basso Cambo', 'A|Jean-Jaurès', 'A|Arènes', 'AEROPORT|Aéroport Toulouse Blagnac']);
export const migrateAgencePlanQuartierVitrophanie = (lieux: Lieu[]): boolean => {
    let changed = false;
    for (const module of lieux.flatMap(l => l.modules)) {
        if (module.type !== AuditModuleType.PLAN_QUARTIER) continue;
        const data = module.data as PlanQuartierData;
        if (!PDQ_AGENCE_STATIONS.has(`${module.line}|${data.stationName}`)) continue;
        for (const occ of data.occurrences ?? []) {
            if (occ.modelId === 'pdq-adhesif' && occ.location === 'Agence commerciale') {
                occ.modelId = PDQ_AGENCE_VITROPHANIE_MODEL_ID;
                changed = true;
            }
        }
    }
    return changed;
};

/** Sauvegarde v2 antérieure au modèle vitrophanie : son référentiel ne le
 *  porte pas — ajouté depuis le seed (jamais un autre modèle touché). */
export const withPdqVitrophanieReference = (references: SignageReference[]): SignageReference[] => {
    if (references.some(r => r.id === PDQ_AGENCE_VITROPHANIE_MODEL_ID)) return references;
    const fresh = buildSignageReferencesSeed().find(r => r.id === PDQ_AGENCE_VITROPHANIE_MODEL_ID);
    return fresh ? [...references, fresh] : references;
};

/** Référence historique du plan de quartier posé sur la vitre latérale des
 *  caisses automatiques de P+R, et de son dos gris opaque contre-collé au
 *  verso (cf. data/adhesives.ts::PR_ADHESIVES_CA). */
const CAISSE_AUTO_PDQ_REFERENCE_ID = 'adca12';
const CAISSE_AUTO_PDQ_BACKING_ID = 'adca13';
/** Modèle du patrimoine PDQ correspondant : adhésif 78x120, même composition
 *  header + plan + footer, posé sans cadre (métier confirmé). */
const CAISSE_AUTO_PDQ_MODEL_ID = 'pdq-adhesif';

/**
 * Un plan de quartier posé sur une caisse automatique est un plan de quartier
 * comme un autre : il appartient au patrimoine PDQ, pas à un second patrimoine
 * parallèle. Historiquement il n'y était pourtant pas — il n'existait que comme
 * un statut d'adhésif (adca12) sur l'équipement CA de l'audit P+R, donc
 * invisible dans le détail par station des Plans de quartier.
 *
 * Cette fonction le rapatrie : UNE occurrence PDQ par caisse automatique,
 * jamais deux. Ce qu'elle préserve, et comment :
 *  - le STATUT constaté → repris tel quel depuis adca12 (jamais réinitialisé) ;
 *  - le CONTEXTE d'implantation → implantationContext + location (zone et nom
 *    de la caisse), pour que « combien de plans sur caisse auto ? » reste une
 *    question à laquelle on répond sans rouvrir l'audit P+R ;
 *  - le DOS GRIS (adca13) → companionReferenceIds : c'est une pièce du MÊME
 *    exemplaire physique, jamais un plan de plus. Elle garde son comptage
 *    propre là où elle est déjà suivie (audit P+R), d'où le simple lien ici ;
 *  - la DATE → completionDate de la caisse quand son audit est terminé (seule
 *    date réelle disponible) ; sinon la date de migration, qui n'est alors
 *    que la date de création de l'enregistrement — le statut Non contrôlé dit
 *    déjà qu'aucun constat n'a eu lieu. Aucune date de constat n'est inventée.
 *  - le COMMENTAIRE de la caisse n'est PAS recopié : il porte sur toute la
 *    borne (tous ses adhésifs), l'attribuer au seul plan serait une erreur.
 *
 * Idempotence : l'occurrence porte un id déterministe dérivé de l'équipement
 * source. Relancée à chaque démarrage et après chaque import, la fonction
 * reconnaît ce qu'elle a déjà écrit et ne duplique rien ; elle met seulement
 * à jour le statut tant que l'occurrence n'a pas été constatée côté PDQ.
 *
 * Mute `lieux` en place ; retourne true si quelque chose a été écrit.
 */
export const migratePrCaisseAutoPlansDeQuartier = (lieux: Lieu[]): boolean => {
    const now = new Date().toISOString();
    let changed = false;

    for (const lieu of lieux) {
        const prModules = lieu.modules.filter(m => m.type === AuditModuleType.PR);
        if (prModules.length === 0) continue;

        // Destination : le module Plans de quartier du même lieu. Un pôle
        // multi-lignes en porte plusieurs (Arènes : A et T1) — on prend le
        // premier, car l'exemplaire est rattaché au LIEU (son parking), pas à
        // une ligne de transport.
        const pdqModule = lieu.modules.find(m => m.type === AuditModuleType.PLAN_QUARTIER);
        if (!pdqModule) continue; // P+R sans station connue — jamais inventée
        const pdqData = pdqModule.data as PlanQuartierData;

        for (const prModule of prModules) {
            for (const zone of (prModule.data as Pr).zones ?? []) {
                for (const equip of zone.equipments ?? []) {
                    if (equip.type !== EquipmentType.CA) continue;
                    // Dérogation locale : une caisse dont la liste blanche
                    // d'adhésifs exclut le plan n'en porte pas.
                    if (equip.adhesiveIds && !equip.adhesiveIds.includes(CAISSE_AUTO_PDQ_REFERENCE_ID)) continue;

                    const status = equip.adhesives?.[CAISSE_AUTO_PDQ_REFERENCE_ID] ?? AdhesiveStatus.NotChecked;
                    // Non applicable = pas de plan sur cette caisse : on ne
                    // crée pas un exemplaire que le terrain a déclaré absent
                    // du parc (différent d'« absent », qui est une anomalie).
                    if (status === AdhesiveStatus.NotApplicable) continue;

                    const occurrenceId = `pdq-ca-${equip.id}`;
                    const existing = pdqData.occurrences.find(o => o.id === occurrenceId);

                    if (existing) {
                        // Déjà migré. Tant que le plan n'a pas été constaté
                        // côté PDQ, l'audit P+R reste sa source de statut ;
                        // dès qu'il l'a été, le patrimoine PDQ fait foi.
                        const untouchedSincePdq = !existing.comment && !(existing.previousConstats?.length);
                        if (untouchedSincePdq && existing.status !== status) {
                            existing.status = status;
                            changed = true;
                        }
                        continue;
                    }

                    const audited = status !== AdhesiveStatus.NotChecked;
                    pdqData.occurrences.push({
                        id: occurrenceId,
                        modelId: CAISSE_AUTO_PDQ_MODEL_ID,
                        status,
                        location: `Caisse auto ${equip.name} — ${zone.name}`,
                        implantationContext: 'pr-caisse-auto',
                        companionReferenceIds: [CAISSE_AUTO_PDQ_BACKING_ID],
                        constatedAt: (audited && equip.completionDate) || now,
                        discoveredAt: (audited && equip.completionDate) || now,
                    });
                    changed = true;
                }
            }
        }
    }

    return changed;
};

/** Ancienne cote des plans de quartier T1, remplacée par la cote validée. */
const T1_PLAN_QUARTIER_LEGACY_DIMENSIONS = '83 x 100 cm';
const T1_PLAN_QUARTIER_DIMENSIONS_VALUE = STATION_EQUIPMENT_DIMENSIONS.planQuartierTram;

/**
 * Plans de quartier T1 créés avec l'ancienne cote (83 x 100 cm) → cote
 * validée 80 x 100 cm. Périmètre strict : modules Équipements Station de la
 * ligne TRAM, emplacements planQuartier dont la cote vaut EXACTEMENT
 * l'ancienne valeur. Seul le champ `dimensions` est réécrit, en place :
 * statut, commentaire, photo, bandeau, fiche horaire, ordre des
 * emplacements restent intacts ; rien n'est supprimé ni recréé. Aéroport
 * Express, Métro et toute autre cote : jamais touchés. Idempotente.
 * Mute `lieux` en place ; retourne true si une cote a été corrigée.
 */
export const migrateT1PlanQuartierDimensions = (lieux: Lieu[]): boolean => {
    let changed = false;
    for (const lieu of lieux) {
        for (const module of lieu.modules) {
            if (module.type !== AuditModuleType.SIGNALETIQUE || module.line !== 'TRAM') continue;
            for (const station of (module.data as ModeData).stations ?? []) {
                const planQuartier = station.signaletique?.planQuartier;
                if (!planQuartier) continue;
                for (const dir of ['meett', 'pdj'] as const) {
                    for (const item of planQuartier[dir] ?? []) {
                        if (item.dimensions === T1_PLAN_QUARTIER_LEGACY_DIMENSIONS) {
                            item.dimensions = T1_PLAN_QUARTIER_DIMENSIONS_VALUE;
                            changed = true;
                        }
                    }
                }
            }
        }
    }
    return changed;
};

/** Arènes (T1) : un seul plan de quartier, direction MEETT. */
const ARENES_T1_STATION_NAME = 'Arènes';

/** Un emplacement plan de quartier porte-t-il une donnée d'audit ? La cote
 *  (dimensions) n'en est pas une : c'est une copie de la configuration. */
const planQuartierHasAuditData = (item: PlanQuartierStatus): boolean =>
    (item.status ?? 'NotChecked') !== 'NotChecked'
    || !!item.comment
    || !!item.photo_base64
    || !!item.photo_note
    || !!item.photo_rotation
    || (item.bannerDirection ?? 'NotChecked') !== 'NotChecked'
    || (item.hap ?? 'NotChecked') !== 'NotChecked';

/**
 * Arènes T1 n'a qu'un plan de quartier, direction MEETT : retire le ou les
 * emplacements « direction Palais de Justice » créés par l'ancienne règle
 * générique (un plan par sens), UNIQUEMENT s'ils sont vierges. Un emplacement
 * portant la moindre donnée d'audit (statut, commentaire, photo, bandeau,
 * fiche horaire) est conservé tel quel et signalé (`keptAudited`).
 * Périmètre : module Équipements Station TRAM d'Arènes, plans de quartier
 * seulement — DAT, plan réseau, BIV, fiches horaires et autres stations ne
 * sont jamais touchés. Idempotente. Mute `lieux` en place.
 */
export const migrateArenesT1PlanQuartier = (lieux: Lieu[]): { changed: boolean; removed: number; keptAudited: number } => {
    let removed = 0;
    let keptAudited = 0;
    for (const lieu of lieux) {
        for (const module of lieu.modules) {
            if (module.type !== AuditModuleType.SIGNALETIQUE || module.line !== 'TRAM') continue;
            for (const station of (module.data as ModeData).stations ?? []) {
                if (station.name !== ARENES_T1_STATION_NAME) continue;
                const planQuartier = station.signaletique?.planQuartier;
                const pdj = planQuartier?.pdj ?? [];
                if (!planQuartier || pdj.length === 0) continue;
                if (pdj.some(planQuartierHasAuditData)) { keptAudited += pdj.length; continue; }
                removed += pdj.length;
                planQuartier.pdj = [];
            }
        }
    }
    return { changed: removed > 0, removed, keptAudited };
};

/** Journalise le résultat de migrateArenesT1PlanQuartier : suppression d'un
 *  plan vierge, ou plan audité conservé (signalé une seule fois). */
export const logArenesT1PlanQuartierMigration = async (result: { removed: number; keptAudited: number }) => {
    if (result.removed > 0) {
        await logEvent({
            type: 'DATA_MIGRATION', entityType: 'planQuartier', entityId: 'arenes-t1-pdj', entityLabel: 'Arènes T1 — direction Palais de Justice',
            summary: 'Arènes T1 : plan de quartier direction Palais de Justice (vierge) retiré — un seul plan, direction MEETT',
        });
    }
    if (result.keptAudited > 0) {
        const alreadyLogged = (await db.events.toArray()).some(e => e.entityId === 'arenes-t1-pdj-audite');
        if (!alreadyLogged) {
            await logEvent({
                type: 'DATA_MIGRATION', entityType: 'planQuartier', entityId: 'arenes-t1-pdj-audite', entityLabel: 'Arènes T1 — direction Palais de Justice',
                summary: 'Arènes T1 : plan de quartier direction Palais de Justice CONSERVÉ (données d\'audit présentes) — à vérifier : la règle prévoit un seul plan, direction MEETT',
            });
        }
    }
};

/**
 * Adhésifs PMR au sol déclarés à tort (PMR_FLOOR_REMOVED_ACCESS_POINTS :
 * accès principal de Capitole). Le module de l'accès retiré est supprimé
 * s'il n'a jamais été audité (statut, photo, commentaire, date, « sans
 * objet ») ; l'accès restant reprend le nom générique « Adhésifs PMR au
 * Sol » d'une station à un seul accès (même objet : id, statut, photos
 * conservés). Module audité : rien n'est touché, signalé (`keptAudited`).
 * Idempotente. Mute `lieux` en place.
 */
export const migrateRemovedPmrFloorAccessPoints = (lieux: Lieu[]): { changed: boolean; keptAudited: string[] } => {
    let changed = false;
    const keptAudited: string[] = [];
    for (const [code, removedAccessPoints] of Object.entries(PMR_FLOOR_REMOVED_ACCESS_POINTS)) {
        for (const lieu of lieux) {
            const ofStation = () => lieu.modules.filter(m =>
                m.type === AuditModuleType.PMR_FLOOR_ADHESIVE && (m.data as PMRFloorAdhesiveData).stationCode === code);
            for (const accessPoint of removedAccessPoints) {
                const target = ofStation().find(m => m.name === `Adhésifs PMR au Sol (${accessPoint})`);
                if (!target) continue;
                const data = target.data as PMRFloorAdhesiveData;
                const audited = !!data.comment || !!data.completionDate || !!data.isNotApplicable
                    || (data.adhesives ?? []).some(a => a.status !== FloorAdhesiveStatus.NotChecked || a.photo_base64 || a.photo_id);
                if (audited) { keptAudited.push(`${data.stationName} — ${accessPoint}`); continue; }
                lieu.modules = lieu.modules.filter(m => m !== target);
                changed = true;
            }
            const remaining = ofStation();
            if (keptAudited.length === 0 && remaining.length === 1 && remaining[0].name !== 'Adhésifs PMR au Sol') {
                remaining[0].name = 'Adhésifs PMR au Sol';
                changed = true;
            }
        }
    }
    return { changed, keptAudited };
};

/**
 * Arènes (métro A) : deux pictogrammes cognitifs, un par totem (escalier
 * gauche côté agence, escalier droit côté entrée métro) au lieu de l'ancien
 * accès unique « Accès côté tram ». Appliquée seulement si le module porte
 * exactement cet ancien accès, jamais contrôlé : il est renommé (même id)
 * et le second accès est ajouté. Accès déjà contrôlé ou liste différente :
 * rien n'est touché, signalé (`keptAudited`). Idempotente.
 */
export const migrateArenesCognitivePictograms = (lieux: Lieu[]): { changed: boolean; keptAudited: boolean } => {
    let changed = false;
    let keptAudited = false;
    for (const lieu of lieux) {
        for (const module of lieu.modules) {
            if (module.type !== AuditModuleType.COGNITIVE_PICTOGRAMS || module.line !== 'A') continue;
            const data = module.data as CognitivePictogramData;
            if (data.stationCode !== 'ARE') continue;
            const pictos = data.pictograms ?? [];
            if (pictos.length !== 1 || pictos[0].accessPointName !== ARENES_LEGACY_COGNITIVE_ACCESS_NAME) continue;
            if (pictos[0].status !== FloorAdhesiveStatus.NotChecked) { keptAudited = true; continue; }
            pictos[0].accessPointName = ARENES_COGNITIVE_ACCESS_NAMES[0];
            pictos.push({ id: uuidv4(), accessPointName: ARENES_COGNITIVE_ACCESS_NAMES[1], status: FloorAdhesiveStatus.NotChecked });
            changed = true;
        }
    }
    return { changed, keptAudited };
};

/** Renomme les accès de pictogrammes cognitifs précisés depuis le terrain
 *  (Mirail-Université, François Verdier…) : même picto physique, statut et
 *  photo conservés. Idempotente. */
export const migrateCognitivePictogramAccessNames = (lieux: Lieu[]): boolean => {
    let changed = false;
    for (const lieu of lieux) {
        for (const module of lieu.modules) {
            if (module.type !== AuditModuleType.COGNITIVE_PICTOGRAMS) continue;
            const data = module.data as CognitivePictogramData;
            const renames = COGNITIVE_ACCESS_NAME_RENAMES[data.stationCode];
            if (!renames) continue;
            for (const picto of data.pictograms ?? []) {
                const renamed = renames[picto.accessPointName];
                if (!renamed) continue;
                picto.accessPointName = renamed;
                changed = true;
            }
        }
    }
    return changed;
};

export const logArenesCognitiveMigration = async (result: { keptAudited: boolean }) => {
    if (!result.keptAudited) return;
    if ((await db.events.toArray()).some(e => e.entityId === 'arenes-cognitif-audite')) return;
    await logEvent({
        type: 'DATA_MIGRATION', entityType: 'pictogram', entityId: 'arenes-cognitif-audite', entityLabel: 'Arènes — pictogrammes cognitifs',
        summary: 'Arènes : pictogramme cognitif « Accès côté tram » déjà contrôlé, conservé tel quel — à vérifier : deux totems attendus (escalier gauche côté agence, escalier droit côté entrée métro)',
    });
};

// --- ECA : traces terrain lors d'une reconstruction depuis la source -------
/** Journalise le report des corrections terrain ECA après une
 *  réinitialisation, et chaque trace non reportée (correspondance absente ou
 *  ambiguë — elle reste dans l'archive de la réinitialisation). */
export const logEcaFieldTraceCarryOver = async (result: EcaCarryOverResult, scope: string) => {
    if (result.carried === 0 && result.unmatched.length === 0) return;
    await logEvent({
        type: 'DATA_MIGRATION', entityType: 'eca', entityId: `eca-field-carry-over:${scope}`, entityLabel: 'ECA — corrections terrain',
        summary: `Réinitialisation (${scope}) : ${result.carried} correction(s) terrain ECA conservée(s)`
            + (result.unmatched.length ? `, ${result.unmatched.length} non reportée(s) — à vérifier (archive)` : ''),
        metadata: { carried: result.carried, unmatched: result.unmatched.length },
    });
    for (const { moduleId, eca } of result.unmatched) {
        await logEvent({
            type: 'DATA_MIGRATION', entityType: 'eca', entityId: eca.id, entityLabel: eca.name,
            summary: `Correction terrain ECA non reportée (correspondance incertaine) — ${eca.name}, ${eca.accessPoint} n°${eca.number} : à ressaisir`,
            metadata: { module: moduleId, accessPoint: eca.accessPoint, number: eca.number, type: eca.type },
        });
    }
};

const ECA_ALIGNMENT_BACKUP_FAILED_ID = 'eca-source-alignment-backup-failed';

/** Journal de l'alignement des valideurs corrigés dans la source : un
 *  événement par valideur aligné, un par conflit (une seule fois — clé
 *  stable). Aucun événement pour un valideur déjà conforme. */
export const logEcaSourceAlignment = async (plan: EcaAlignmentEntry[], backupFailed = false) => {
    const reportable = plan.filter(e => e.outcome === 'aligned' || e.outcome === 'conflict' || e.outcome === 'missing');
    if (reportable.length === 0 && !backupFailed) return;
    const known = new Set((await db.events.toArray()).map(e => e.entityId));
    if (backupFailed && !known.has(ECA_ALIGNMENT_BACKUP_FAILED_ID)) {
        await logEvent({
            type: 'DATA_MIGRATION', entityType: 'eca', entityId: ECA_ALIGNMENT_BACKUP_FAILED_ID, entityLabel: 'ECA — alignement sur la source corrigée',
            summary: "Alignement ECA non appliqué : sauvegarde locale impossible (stockage plein ?) — aucun valideur modifié, nouvel essai au prochain démarrage",
        });
    }
    for (const entry of reportable) {
        const { correction: c, outcome } = entry;
        const entityId = `eca-source-${outcome === 'aligned' ? 'alignment' : 'conflict'}:${c.moduleId}|${c.accessPoint}|${c.number}`;
        if (known.has(entityId)) continue;
        const label = `${c.stationCode} — ${c.accessPoint} n°${c.number}`;
        await logEvent({
            type: 'DATA_MIGRATION', entityType: 'eca', entityId, entityLabel: label,
            summary: outcome === 'aligned'
                ? `ECA ${label} aligné sur la source corrigée (relevé terrain) : ${c.previousType} → ${confirmedSourceTemplate(c)?.type}`
                : `ECA ${label} non aligné sur la source corrigée (${entry.reason}) — conservé tel quel, à contrôler`,
            metadata: { module: c.moduleId, accessPoint: c.accessPoint, number: c.number, outcome, ...(entry.eca ? { storedType: entry.eca.type } : {}) },
        });
    }
};

// --- Caisses automatiques P+R : nombre théorique modifiable ---------------
// Le nombre de caisses d'une zone EST la liste de ses équipements CA (la
// structure du P+R) : ajouter ou retirer une caisse modifie cette liste, rien
// d'autre. Le modèle ne porte pas de « nombre mesuré » distinct : l'audit
// terrain se lit sur chaque caisse (statuts de ses adhésifs), jamais déduit.

const findPrZone = (lieu: Lieu, moduleId: string, zoneId: string): PrZone | undefined =>
    (lieu.modules.find(m => m.id === moduleId && m.type === AuditModuleType.PR)?.data as Pr | undefined)
        ?.zones.find(z => z.id === zoneId);

const caisseAutoPdqOccurrenceId = (equipmentId: string) => `pdq-ca-${equipmentId}`;

/** Ajoute une caisse automatique à une zone P+R (nom suivant : CA01, CA02…)
 *  et crée son plan de quartier (repère 12) avec la même règle que la
 *  migration — une seule occurrence, jamais deux. Mute `lieu`. */
export const addPrCaisseAuto = (lieu: Lieu, moduleId: string, zoneId: string): Equipment | undefined => {
    const zone = findPrZone(lieu, moduleId, zoneId);
    if (!zone) return undefined;
    const numbers = zone.equipments
        .filter(e => e.type === EquipmentType.CA)
        .map(e => parseInt(e.name.replace(/\D/g, ''), 10))
        .filter(n => !isNaN(n));
    const next = (numbers.length ? Math.max(...numbers) : 0) + 1;
    const equipment: Equipment = {
        id: uuidv4(),
        name: `CA${String(next).padStart(2, '0')}`,
        type: EquipmentType.CA,
        adhesives: createInitialAdhesiveStatus(getEquipmentAdhesives(EquipmentType.CA)),
        comment: '',
    };
    zone.equipments.push(equipment);
    migratePrCaisseAutoPlansDeQuartier([lieu]);
    return equipment;
};

/** Raison pour laquelle une caisse ne peut pas être retirée, ou null.
 *  Une caisse qui porte une donnée terrain (statut constaté, commentaire,
 *  date, ou plan de quartier déjà constaté) n'est jamais supprimée : une
 *  quantité théorique ne doit pas effacer un historique. */
export const getPrCaisseRemovalBlocker = (lieu: Lieu, moduleId: string, zoneId: string, equipmentId: string): string | null => {
    const zone = findPrZone(lieu, moduleId, zoneId);
    const equipment = zone?.equipments.find(e => e.id === equipmentId);
    if (!equipment || equipment.type !== EquipmentType.CA) return 'Caisse introuvable.';
    const audited = Object.values(equipment.adhesives ?? {}).some(st => st !== AdhesiveStatus.NotChecked)
        || !!equipment.comment || !!equipment.completionDate;
    if (audited) return 'Cette caisse a déjà été auditée : elle ne peut pas être retirée.';
    const occId = caisseAutoPdqOccurrenceId(equipmentId);
    const occ = lieu.modules.filter(m => m.type === AuditModuleType.PLAN_QUARTIER)
        .flatMap(m => (m.data as PlanQuartierData).occurrences ?? [])
        .find(o => o.id === occId);
    if (occ && (occ.status !== AdhesiveStatus.NotChecked || occ.comment || occ.previousConstats?.length)) {
        return 'Le plan de quartier de cette caisse a déjà été constaté : elle ne peut pas être retirée.';
    }
    return null;
};

/** Retire une caisse jamais auditée, ainsi que son plan de quartier non
 *  constaté. Refuse (false) dès qu'une donnée terrain existe. Mute `lieu`. */
export const removePrCaisseAuto = (lieu: Lieu, moduleId: string, zoneId: string, equipmentId: string): boolean => {
    if (getPrCaisseRemovalBlocker(lieu, moduleId, zoneId, equipmentId)) return false;
    const zone = findPrZone(lieu, moduleId, zoneId)!;
    zone.equipments = zone.equipments.filter(e => e.id !== equipmentId);
    const occId = caisseAutoPdqOccurrenceId(equipmentId);
    for (const m of lieu.modules) {
        if (m.type !== AuditModuleType.PLAN_QUARTIER) continue;
        const data = m.data as PlanQuartierData;
        data.occurrences = (data.occurrences ?? []).filter(o => o.id !== occId);
    }
    return true;
};

/**
 * Réconciliation complète Plans de quartier : ajoute les modules manquants
 * (même patron que la migration v8 LAE — extrait de generateInitialLieuxDataAsync,
 * jamais une régénération complète) PUIS sème/enrichit l'inventaire initial
 * connu (cf. seedPlanQuartierInitialInventory ci-dessus).
 *
 * Appelée à la fois par init() (démarrage) et par handleImportJsonData
 * (immédiatement après un import) : un import v1 (antérieur à cette
 * fonctionnalité) ne contient aucun module PLAN_QUARTIER — sans cette
 * réconciliation, l'audit resterait invisible jusqu'au prochain rechargement
 * complet de l'application, alors que rien n'est perdu (le module et son
 * inventaire réapparaissent bien après un reload). Le référentiel
 * signalétique n'est pas concerné ici : sa préservation lors d'un import v1
 * relève de utils/signageSerializer.ts, jamais de cette fonction.
 *
 * Retourne le tableau de lieux (nouvelle référence si des modules ont été
 * ajoutés), un indicateur de changement, les modules renommés et le rapport
 * de conflits (effets de bord sur photos / journal : à la charge de l'appelant,
 * une fois les données écrites).
 */
export interface PlanQuartierReconciliation {
    lieux: Lieu[];
    changed: boolean;
    /** Modules renommés (Blagnac ligne C) : à répercuter sur les photos APRÈS l'écriture. */
    moduleRenames: { lieuId: string; from: string; to: string; itemIds: string[] }[];
    /** Conflits avec l'inventaire connu : à journaliser APRÈS l'écriture. */
    seedReport: PlanQuartierSeedReport;
}
export const reconcilePlanQuartier = async (lieux: Lieu[]): Promise<PlanQuartierReconciliation> => {
    let changed = false;
    let result = lieux;

    const hasPlanQuartierModules = result.some(l => l.modules.some(m => m.type === AuditModuleType.PLAN_QUARTIER));
    if (!hasPlanQuartierModules) {
        const freshData = await generateInitialLieuxDataAsync();
        const freshByLieuName = new Map(freshData.map(l => [l.name, l]));
        result = result.map(lieu => {
            const freshLieu = freshByLieuName.get(lieu.name);
            if (!freshLieu) return lieu;
            const missingPdqModules = freshLieu.modules.filter(m => m.type === AuditModuleType.PLAN_QUARTIER);
            if (missingPdqModules.length === 0) return lieu;
            changed = true;
            return { ...lieu, modules: [...lieu.modules, ...missingPdqModules] };
        });
    }

    // Collision d'identifiants du module Blagnac (ligne C) — avant tout le reste.
    const moduleRenames = [...migrateBlagnacLineCPlanQuartierIds(result), ...migrateDuplicateModuleIds(result)];
    if (moduleRenames.length > 0) changed = true;
    if (migrateAgencePlanQuartierVitrophanie(result)) changed = true;
    const seedReport: PlanQuartierSeedReport = { conflicts: [] };
    if (seedPlanQuartierInitialInventory(result, seedReport)) changed = true;
    if (migratePrCaisseAutoPlansDeQuartier(result)) changed = true;

    return { lieux: result, changed, moduleRenames, seedReport };
};

/** Identifiants historiques du module Plans de quartier de Blagnac : le même
 *  couple (module.id, data.id) était partagé par les modules de la ligne C, du
 *  T1 et de la LAE — l'application retrouvant un module par son identifiant, les
 *  trois s'ouvraient sur le premier. Seul le module de la ligne C reçoit un
 *  identifiant propre ; T1 et LAE (hors périmètre) gardent l'identifiant
 *  historique. Les exemplaires, leur historique et leurs photos suivent. */
export const BLAGNAC_PDQ_LEGACY_MODULE_ID = 'module-pdq-sta-hub-bla';
export const BLAGNAC_PDQ_LEGACY_DATA_ID = 'pdq-data-sta-hub-bla';
export const BLAGNAC_PDQ_LINE_C_MODULE_ID = 'module-pdq-sta-hub-bla-c';
export const BLAGNAC_PDQ_LINE_C_DATA_ID = 'pdq-data-sta-hub-bla-c';
export const migrateBlagnacLineCPlanQuartierIds = (lieux: Lieu[]): { lieuId: string; from: string; to: string; itemIds: string[] }[] => {
    const renames: { lieuId: string; from: string; to: string; itemIds: string[] }[] = [];
    for (const lieu of lieux) {
        for (const module of lieu.modules) {
            if (module.type !== AuditModuleType.PLAN_QUARTIER || module.line !== 'C') continue;
            if (module.id !== BLAGNAC_PDQ_LEGACY_MODULE_ID) continue;
            const data = module.data as PlanQuartierData;
            module.id = BLAGNAC_PDQ_LINE_C_MODULE_ID;
            if (data.id === BLAGNAC_PDQ_LEGACY_DATA_ID) data.id = BLAGNAC_PDQ_LINE_C_DATA_ID;
            renames.push({ lieuId: lieu.id, from: BLAGNAC_PDQ_LEGACY_MODULE_ID, to: BLAGNAC_PDQ_LINE_C_MODULE_ID, itemIds: data.occurrences.map(o => o.id) });
        }
    }
    return renames;
};

/** Éléments d'un module (identifiants d'occurrences / directions / DAT) qui
 *  portent photos et historiques : sert à rattacher les photos au module renommé. */
const moduleItemIds = (module: AuditModule): string[] => {
    if (module.type === AuditModuleType.PLAN_QUARTIER) return (module.data as PlanQuartierData).occurrences.map(o => o.id);
    if (module.type === AuditModuleType.DAT) {
        return ((module.data as ModeData).stations ?? []).flatMap(st => (st.directions ?? []).flatMap(d => [d.id, ...(d.dats ?? []).map(x => x.id)]));
    }
    return [];
};

/**
 * Collisions techniques d'identifiants de module (hub de Blagnac : DAT des
 * lignes C / T1 / LAE ; Plans de quartier T1 / LAE). L'application retrouve un
 * module par son identifiant : à identifiant partagé, les modules s'ouvraient
 * sur le premier. Pour chaque identifiant porté par plusieurs modules DAT ou
 * Plans de quartier d'un même lieu, le module qui porte le plus de contenu
 * (ou, à égalité, le premier) GARDE l'identifiant historique — ses photos et
 * relevés n'ont donc pas à bouger — et chacun des autres reçoit un
 * identifiant stable suffixé par sa ligne (`-tram`, `-aeroport`, `-c`, selon la
 * convention déjà utilisée pour le Plans de quartier de la ligne C). Seuls
 * module.id et data.id changent : aucun contenu patrimonial n'est modifié.
 * Idempotente (une fois les identifiants uniques, plus rien à faire).
 */
export const migrateDuplicateModuleIds = (lieux: Lieu[]): { lieuId: string; from: string; to: string; itemIds: string[] }[] => {
    const renames: { lieuId: string; from: string; to: string; itemIds: string[] }[] = [];
    for (const lieu of lieux) {
        const groups = new Map<string, AuditModule[]>();
        for (const m of lieu.modules) {
            if (m.type !== AuditModuleType.DAT && m.type !== AuditModuleType.PLAN_QUARTIER) continue;
            groups.set(m.id, [...(groups.get(m.id) ?? []), m]);
        }
        for (const [id, mods] of groups) {
            if (mods.length < 2) continue;
            const owner = mods.reduce((best, m) => moduleItemIds(m).length > moduleItemIds(best).length ? m : best, mods[0]);
            const ownerDataId = (owner.data as { id?: string }).id;
            const taken = new Set(lieu.modules.map(m => m.id));
            for (const m of mods) {
                if (m === owner) continue;
                let to = `${id}-${String(m.line).toLowerCase()}`;
                for (let n = 2; taken.has(to); n++) to = `${id}-${String(m.line).toLowerCase()}-${n}`;
                taken.add(to);
                const data = m.data as { id?: string };
                if (data.id && data.id === ownerDataId) data.id = `${data.id}${to.slice(id.length)}`;
                renames.push({ lieuId: lieu.id, from: id, to, itemIds: moduleItemIds(m) });
                m.id = to;
            }
        }
    }
    return renames;
};

/** Photos rattachées par (moduleId, itemId) : suivent le module renommé. */
export const relinkPhotosToModule = async (renames: { lieuId: string; from: string; to: string; itemIds: string[] }[]): Promise<void> => {
    try {
        for (const r of renames) {
            const ids = new Set(r.itemIds);
            const photos = await db.photos.where('moduleId').equals(r.from).toArray();
            for (const photo of photos) {
                if (photo.lieuId === r.lieuId && ids.has(photo.itemId)) await db.photos.update(photo.id, { moduleId: r.to });
            }
        }
    } catch (error) {
        console.error('Rattachement des photos au module renommé impossible (non bloquant) :', error);
    }
};

/** Extension de la ligne B (Parc du Canal, Labège Madron) : stations FUTURES
 *  tant qu'elles ne sont pas mises en service. Les bases antérieures les
 *  portaient en service (migration Dexie v10) : leurs modules repassent en
 *  « futur » — saisies, relevés et identifiants intacts, simplement hors des
 *  statistiques d'exploitation. Idempotente. Mute `lieux`. */
export const migrateLineBExtensionFuture = (lieux: Lieu[]): boolean => {
    let changed = false;
    for (const lieu of lieux) {
        if (!LINE_B_EXTENSION_LIEUX.has(lieu.name)) continue; // Labège Madron porte aussi la ligne C : seuls ses modules B comptent
        for (const module of lieu.modules) {
            if (module.line !== 'B') continue;
            if (!module.isFuture) { module.isFuture = true; changed = true; }
            if (module.type === AuditModuleType.DAT) {
                for (const station of (module.data as ModeData).stations ?? []) {
                    if (!station.isFuture) { station.isFuture = true; changed = true; }
                }
            }
        }
    }
    return changed;
};
