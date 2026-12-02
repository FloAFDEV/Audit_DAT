// tests/pdqAgenceVitrophanie.test.ts
// Plans de quartier des vitrines d'agence commerciale (Basso Cambo, Aéroport
// Toulouse Blagnac, Jean-Jaurès, Arènes) : modèle « vitrophanie +
// plastification ». Reclassement SUR PLACE des occurrences existantes
// (id, statut, historique, commentaire, photos conservés), sans doublon ni
// autre plan touché ; désignation cohérente dans les exports.
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../db';
import useAuditStore, { migrateAgencePlanQuartierVitrophanie } from '../store';
import { generateInitialLieuxDataAsync } from '../data/builder';
import { buildSignageReferencesSeed } from '../data/signage_seed';
import { buildPatrimoineIndex } from '../utils/cockpit/patrimoineIndex';
import { buildLieuxCsvContent } from '../utils/csvExporter';
import { lieuxForPlanQuartierExport } from '../utils/cockpit/signaletiquePlansQuartier';
import { buildImplantationLineSheets, buildPoseRows } from '../components/cockpit/implantationsExportRows';
import { buildFullExportPayload } from '../utils/signageSerializer';
import { AdhesiveStatus, AuditModuleType, Lieu, PlanQuartierData, PlanQuartierOccurrence } from '../types';

const DESIGNATION = 'Plan de quartier 78×120 (vitrophanie + plastification)';
const AGENCES = [['A', 'Basso Cambo'], ['AEROPORT', 'Aéroport Toulouse Blagnac'], ['A', 'Jean-Jaurès'], ['A', 'Arènes']];
const NOW = '2026-01-01T00:00:00.000Z';

const pdqModule = (lieux: Lieu[], line: string, stationName: string) => lieux.flatMap(l => l.modules)
    .find(m => m.type === AuditModuleType.PLAN_QUARTIER && m.line === line && (m.data as PlanQuartierData).stationName === stationName)!;
const occurrences = (lieux: Lieu[]) => lieux.flatMap(l => l.modules)
    .filter(m => m.type === AuditModuleType.PLAN_QUARTIER)
    .flatMap(m => (m.data as PlanQuartierData).occurrences);
const agencyOccurrences = (lieux: Lieu[]) => occurrences(lieux).filter(o => o.location === 'Agence commerciale');

/** Appareil déjà provisionné AVANT ce changement : les 4 plans d'agence
 *  semés en pdq-adhesif, dont un déjà audité (statut, historique, photo). */
const legacyLieux = async (): Promise<Lieu[]> => {
    const lieux = await generateInitialLieuxDataAsync();
    AGENCES.forEach(([line, station], i) => {
        const occ: PlanQuartierOccurrence = {
            id: `agence-${i}`, modelId: 'pdq-adhesif', location: 'Agence commerciale',
            status: AdhesiveStatus.NotChecked, comment: 'Support à confirmer sur le terrain (plastifié ou adhésif selon la commande).',
            constatedAt: NOW, discoveredAt: NOW,
        };
        if (station === 'Jean-Jaurès') Object.assign(occ, {
            status: AdhesiveStatus.ToBeReplaced, comment: 'Décollé en bas à droite',
            photos: [{ id: 'photo-1', base64: 'data:image/jpeg;base64,AAAA' }],
            previousConstats: [{ status: AdhesiveStatus.OK, constatedAt: '2025-06-01T00:00:00.000Z' }],
        });
        (pdqModule(lieux, line, station).data as PlanQuartierData).occurrences.push(occ);
    });
    // Autre adhésif, hors agence : ne doit jamais bouger.
    (pdqModule(lieux, 'A', 'Marengo-SNCF').data as PlanQuartierData).occurrences.push({
        id: 'marengo-interieur', modelId: 'pdq-adhesif', location: 'Intérieur station', status: AdhesiveStatus.OK, constatedAt: NOW, discoveredAt: NOW,
    });
    return lieux;
};

describe('catalogue', () => {
    it('modèle vitrophanie : désignation, support et format 78×120 des plans d\'agence', () => {
        const ref = buildSignageReferencesSeed().find(r => r.id === 'pdq-vitrophanie')!;
        expect(ref).toMatchObject({ name: DESIGNATION, auditType: 'PDQ', support: 'vitrophanie', dimensions: { width: 78, height: 120, unit: 'cm' } });
    });
});

describe('reclassement des 4 plans d\'agence', () => {
    it('sur place : mêmes ids, statuts, commentaires, historiques et photos ; rien d\'autre touché ; idempotent', async () => {
        const lieux = await legacyLieux();
        const before = JSON.parse(JSON.stringify(lieux));
        expect(migrateAgencePlanQuartierVitrophanie(lieux)).toBe(true);

        const after = agencyOccurrences(lieux);
        expect(after.map(o => o.id).sort()).toEqual(['agence-0', 'agence-1', 'agence-2', 'agence-3']);
        expect(after.every(o => o.modelId === 'pdq-vitrophanie')).toBe(true);
        // Seul modelId change sur ces 4 occurrences.
        const strip = (o: PlanQuartierOccurrence) => ({ ...o, modelId: undefined });
        expect(after.map(strip)).toEqual(agencyOccurrences(before).map(strip));
        const jj = after.find(o => o.id === 'agence-2')!;
        expect(jj).toMatchObject({ status: AdhesiveStatus.ToBeReplaced, comment: 'Décollé en bas à droite', photos: [{ id: 'photo-1' }] });
        expect(jj.previousConstats).toHaveLength(1);
        // Tout le reste strictement identique.
        const others = (ls: Lieu[]) => occurrences(ls).filter(o => o.location !== 'Agence commerciale');
        expect(others(lieux)).toEqual(others(before));

        expect(migrateAgencePlanQuartierVitrophanie(lieux)).toBe(false);
    });

    it('au démarrage d\'un appareil existant : 4 plans d\'agence, aucun doublon, adhésifs hors agence intacts', async () => {
        localStorage.clear();
        await db.lieux.clear();
        await db.signageReferences.clear();
        useAuditStore.setState({ lieux: [], isLoading: true, signageReferences: [] });
        const legacy = await legacyLieux();
        await db.lieux.bulkPut(legacy);
        // Référentiel local antérieur : sans le modèle vitrophanie.
        await db.signageReferences.bulkAdd(buildSignageReferencesSeed().filter(r => r.id !== 'pdq-vitrophanie'));

        await useAuditStore.getState().init();
        const lieux = useAuditStore.getState().lieux;

        const agences = agencyOccurrences(lieux);
        expect(agences).toHaveLength(4);
        expect(agences.every(o => o.modelId === 'pdq-vitrophanie')).toBe(true);
        for (const [line, station] of AGENCES) {
            const occs = (pdqModule(lieux, line, station).data as PlanQuartierData).occurrences.filter(o => o.location === 'Agence commerciale');
            expect([station, occs.length]).toEqual([station, 1]);
        }
        expect(occurrences(lieux).find(o => o.id === 'marengo-interieur')).toMatchObject({ modelId: 'pdq-adhesif', status: AdhesiveStatus.OK });

        // Modèle ajouté au catalogue local (ajout seul).
        const refs = await db.signageReferences.toArray();
        expect(refs.filter(r => r.id === 'pdq-vitrophanie')).toHaveLength(1);
        expect(useAuditStore.getState().signageReferences.some(r => r.id === 'pdq-vitrophanie')).toBe(true);
        const index = buildPatrimoineIndex(lieux, refs);
        expect(index.byReference.get('pdq-vitrophanie')?.installedCount).toBe(4);
        expect(index.implantations.filter(i => i.referenceId === 'pdq-vitrophanie').map(i => i.lieuName).sort())
            .toEqual(['Arènes', 'Aéroport Toulouse Blagnac', 'Basso Cambo', 'Jean-Jaurès']);

        // Deuxième démarrage : rien de plus.
        await useAuditStore.getState().init();
        expect(agencyOccurrences(useAuditStore.getState().lieux)).toHaveLength(4);
        expect((await db.signageReferences.toArray()).filter(r => r.id === 'pdq-vitrophanie')).toHaveLength(1);
    });

    it('restauration d\'une sauvegarde v2 antérieure : plans reclassés, modèle présent au référentiel', async () => {
        const payload = JSON.stringify({
            exportDate: NOW, formatVersion: 2,
            data: await legacyLieux(),
            signageReferences: buildSignageReferencesSeed().filter(r => r.id !== 'pdq-vitrophanie'),
        });
        await useAuditStore.getState().handleImportJsonData(payload);
        expect(agencyOccurrences(useAuditStore.getState().lieux).map(o => o.modelId)).toEqual(Array(4).fill('pdq-vitrophanie'));
        expect((await db.signageReferences.toArray()).filter(r => r.id === 'pdq-vitrophanie')).toHaveLength(1);
        const full = await buildFullExportPayload();
        expect(full.signageReferences.some(r => r.id === 'pdq-vitrophanie')).toBe(true);
    }, 20000);
});

describe('exports', () => {
    it('Plans de quartier (CSV), CSV de pose et Excel : nouvelle désignation pour les 4, jamais « adhésif »', async () => {
        const lieux = await legacyLieux();
        migrateAgencePlanQuartierVitrophanie(lieux);
        const refs = buildSignageReferencesSeed();

        const csv = buildLieuxCsvContent(lieuxForPlanQuartierExport(lieux), refs)!;
        const agenceRows = csv.split('\n').filter(r => r.includes('Agence commerciale'));
        expect(agenceRows).toHaveLength(4);
        expect(agenceRows.every(r => r.includes(DESIGNATION) && !/adhésif \|/i.test(r))).toBe(true);
        expect(csv.split('\n').find(r => r.includes('Intérieur station') && r.includes('Marengo'))).toMatch(/Plan de quartier \(adhésif\)/);

        const refById = new Map(refs.map(r => [r.id, r]));
        const index = buildPatrimoineIndex(lieux, refs);
        const items = index.implantations.filter(i => i.context === 'Agence commerciale');
        const sheets = buildImplantationLineSheets(items, refById);
        const xlsxRows = sheets.flatMap(s => s.rows);
        expect(xlsxRows).toHaveLength(4);
        expect(xlsxRows.every(r => r.reference === 'pdq-vitrophanie' && r.designation === DESIGNATION && r.catalogDesignation === DESIGNATION && r.dimensions === '78 × 120 cm')).toBe(true);
        const pose = buildPoseRows(sheets, refById);
        expect(pose).toHaveLength(4);
        expect(pose.every(r => r.designation === DESIGNATION && r.family === 'Plan de quartier' && r.visual === 'references/pdq-78x120.webp')).toBe(true);
    });
});
