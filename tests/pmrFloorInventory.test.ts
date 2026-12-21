// tests/pmrFloorInventory.test.ts
// =================================================================
// PMR au sol — Qté réseau de l'Inventaire détaillé.
// Les matières sont des variantes du MÊME adhésif : chaque implantation
// compte une seule fois, sous la matière qui lui est attribuée
// (getPmrMaterial) ; matière introuvable → « Matière non renseignée »,
// jamais une matière déduite ; module « sans objet » → rien à compter.
// =================================================================
import { describe, it, expect } from 'vitest';
import { computeAdhesiveInventory } from '../hooks/useStats';
import { generateInitialLieuxDataAsync } from '../data/builder';
import { buildSignageReferencesSeed } from '../data/signage_seed';
import { PMR_UNKNOWN_MATERIAL_LABEL } from '../data/pmr_materials';
import { AuditModuleType, FloorAdhesiveStatus, Lieu, PMRFloorAdhesiveData } from '../types';
import { migratePmrFloorExtraAccessPoints, migrateRemovedPmrFloorAccessPoints } from '../store';
import { createSpecificPmrFloorAdhesiveModule } from '../data/builder';
import { LINE_A_STATIONS } from '../data/stations';

const pmrRows = (lieux: Lieu[]) =>
    computeAdhesiveInventory(lieux, buildSignageReferencesSeed()).filter(i => i.id.startsWith('pmr-sol-'));
const qtyOf = (rows: ReturnType<typeof pmrRows>, materialStart: string) =>
    rows.find(r => r.material.startsWith(materialStart))?.quantity;
const pmrModules = (lieux: Lieu[]) =>
    lieux.flatMap(l => l.modules).filter(m => m.type === AuditModuleType.PMR_FLOOR_ADHESIVE);

describe('Inventaire détaillé — PMR au sol', () => {
    it('46 modules (dont 2 de l\'extension B future), 1 sans objet (Jean-Jaurès) → 43 adhésifs d\'exploitation, une seule fois chacun', async () => {
        const lieux = await generateInitialLieuxDataAsync();
        const modules = pmrModules(lieux);
        expect(modules).toHaveLength(46);
        const notApplicable = modules.filter(m => (m.data as PMRFloorAdhesiveData).isNotApplicable);
        expect(notApplicable.map(m => [(m.data as PMRFloorAdhesiveData).stationName, m.name]))
            .toEqual([['Jean-Jaurès', 'Adhésifs PMR au Sol (Accès Historique)']]);

        const rows = pmrRows(lieux);
        expect(rows.reduce((sum, r) => sum + r.quantity, 0)).toBe(43);
    });

    it('répartition par matière réelle (relevé terrain) : 12 / 27 / 4 ; extension B future (PTC, Labège) hors total', async () => {
        const rows = pmrRows(await generateInitialLieuxDataAsync());
        expect(qtyOf(rows, 'Vinyle WALL colle renforcée + plastification sol Ultra Protect')).toBe(12);
        expect(qtyOf(rows, 'Vinyle WALL colle renforcée + plastification sol traditionnelle')).toBe(27);
        expect(qtyOf(rows, 'Adhésif renforcé bitume')).toBe(4);
        expect(rows.some(r => r.material === PMR_UNKNOWN_MATERIAL_LABEL)).toBe(false);
        expect(rows).toHaveLength(3);
    });

    it('une implantation n\'apparaît que sur UNE ligne (vue station : Arènes = 1 adhésif, une seule matière)', async () => {
        const lieux = await generateInitialLieuxDataAsync();
        const arenes = lieux.filter(l => l.modules.some(m =>
            m.type === AuditModuleType.PMR_FLOOR_ADHESIVE && (m.data as PMRFloorAdhesiveData).stationName === 'Arènes'));
        const rows = pmrRows(arenes).filter(r => r.quantity > 0);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ material: 'Vinyle WALL colle renforcée + plastification sol Ultra Protect', quantity: 1 });
    });

    it('Labège Madron (CLB future) : hors inventaire d\'exploitation, sa matière n\'est jamais déduite', async () => {
        const lieux = await generateInitialLieuxDataAsync();
        const labege = lieux.filter(l => l.modules.some(m =>
            m.type === AuditModuleType.PMR_FLOOR_ADHESIVE && (m.data as PMRFloorAdhesiveData).stationName === 'Labège Madron'));
        const rows = pmrRows(labege).filter(r => r.quantity > 0);
        expect(rows).toEqual([]);
    });

    it('un module passé « sans objet » sort du total ; aucune ligne « non renseignée » quand toutes les matières sont connues', async () => {
        const lieux = await generateInitialLieuxDataAsync();
        const basso = pmrModules(lieux).find(m => (m.data as PMRFloorAdhesiveData).stationName === 'Basso Cambo')!;
        (basso.data as PMRFloorAdhesiveData).isNotApplicable = true;
        const rows = pmrRows(lieux);
        expect(rows.reduce((sum, r) => sum + r.quantity, 0)).toBe(42);
        expect(qtyOf(rows, 'Vinyle WALL colle renforcée + plastification sol Ultra Protect')).toBe(11);

        const known = lieux.filter(l => l.name === 'Arènes');
        expect(pmrRows(known).some(r => r.material === PMR_UNKNOWN_MATERIAL_LABEL)).toBe(false);
    });

    it('Esquirol : entrée ascenseur (ASC) + accès principal (PRI) ; Capitole : entrée ascenseur seulement — Ultra Protect', async () => {
        const lieux = await generateInitialLieuxDataAsync();
        const expected: Record<string, string[]> = {
            Esquirol: ['Adhésifs PMR au Sol (Accès Bas (ASC))', 'Adhésifs PMR au Sol (Accès Haut (PRI))'],
            Capitole: ['Adhésifs PMR au Sol'],
        };
        for (const [station, names] of Object.entries(expected)) {
            expect(pmrModules(lieux).filter(m => (m.data as PMRFloorAdhesiveData).stationName === station).map(m => m.name)).toEqual(names);
            const rows = pmrRows(lieux.filter(l => l.modules.some(m => (m.data as PMRFloorAdhesiveData)?.stationName === station
                && m.type === AuditModuleType.PMR_FLOOR_ADHESIVE))).filter(r => r.quantity > 0);
            expect(rows).toEqual([expect.objectContaining({ material: 'Vinyle WALL colle renforcée + plastification sol Ultra Protect', quantity: names.length })]);
        }
    });
});

describe('migratePmrFloorExtraAccessPoints — base existante', () => {
    it('renomme le module générique (statut conservé), ajoute l\'accès principal, idempotente', async () => {
        const lieux = await generateInitialLieuxDataAsync();
        // Simule une base d'avant : un seul module générique à Esquirol, déjà audité.
        for (const lieu of lieux) {
            lieu.modules = lieu.modules.filter(m => !(m.type === AuditModuleType.PMR_FLOOR_ADHESIVE
                && (m.data as PMRFloorAdhesiveData).stationCode === 'ESQ' && m.name.includes('PRI')));
        }
        const esq = pmrModules(lieux).find(m => (m.data as PMRFloorAdhesiveData).stationCode === 'ESQ')!;
        esq.name = 'Adhésifs PMR au Sol';
        (esq.data as PMRFloorAdhesiveData).adhesives[0].status = FloorAdhesiveStatus.OK;
        const id = esq.id;

        expect(migratePmrFloorExtraAccessPoints(lieux)).toBe(true);
        const after = pmrModules(lieux).filter(m => (m.data as PMRFloorAdhesiveData).stationCode === 'ESQ');
        expect(after.map(m => m.name)).toEqual(['Adhésifs PMR au Sol (Accès Bas (ASC))', 'Adhésifs PMR au Sol (Accès Haut (PRI))']);
        expect(after[0].id).toBe(id);
        expect((after[0].data as PMRFloorAdhesiveData).adhesives[0].status).toBe(FloorAdhesiveStatus.OK);
        expect((after[1].data as PMRFloorAdhesiveData).adhesives[0].status).toBe(FloorAdhesiveStatus.NotChecked);

        expect(migratePmrFloorExtraAccessPoints(lieux)).toBe(false);
        expect(pmrModules(lieux).filter(m => (m.data as PMRFloorAdhesiveData).stationCode === 'ESQ')).toHaveLength(2);
    });
});

describe('migrateRemovedPmrFloorAccessPoints — Capitole, accès haut retiré', () => {
    /** Base d'avant : Capitole porte l'entrée ascenseur (ASC, auditée) ET l'accès principal (PRI). */
    const legacyCapitole = async () => {
        const lieux = await generateInitialLieuxDataAsync();
        const lieu = lieux.find(l => l.modules.some(m => (m.data as PMRFloorAdhesiveData)?.stationCode === 'CAP'
            && m.type === AuditModuleType.PMR_FLOOR_ADHESIVE))!;
        const asc = lieu.modules.find(m => m.type === AuditModuleType.PMR_FLOOR_ADHESIVE && (m.data as PMRFloorAdhesiveData).stationCode === 'CAP')!;
        asc.name = 'Adhésifs PMR au Sol (Accès Bas (ASC))';
        (asc.data as PMRFloorAdhesiveData).adhesives[0].status = FloorAdhesiveStatus.OK;
        const station = LINE_A_STATIONS.find(s => s.code === 'CAP')!;
        lieu.modules.push(createSpecificPmrFloorAdhesiveModule('Adhésifs PMR au Sol (Accès Haut (PRI))', station, 'A'));
        const capModules = () => pmrModules(lieux).filter(m => (m.data as PMRFloorAdhesiveData).stationCode === 'CAP');
        return { lieux, asc, capModules };
    };

    it('retire l\'accès haut vierge, l\'entrée ascenseur garde son id et son statut, idempotente', async () => {
        const { lieux, asc, capModules } = await legacyCapitole();
        expect(capModules()).toHaveLength(2);
        expect(migrateRemovedPmrFloorAccessPoints(lieux)).toEqual({ changed: true, keptAudited: [] });
        expect(capModules().map(m => m.name)).toEqual(['Adhésifs PMR au Sol']);
        expect(capModules()[0].id).toBe(asc.id);
        expect((capModules()[0].data as PMRFloorAdhesiveData).adhesives[0].status).toBe(FloorAdhesiveStatus.OK);
        expect(migrateRemovedPmrFloorAccessPoints(lieux)).toEqual({ changed: false, keptAudited: [] });
        // La migration des accès supplémentaires ne le recrée pas.
        expect(migratePmrFloorExtraAccessPoints(lieux)).toBe(false);
        expect(capModules()).toHaveLength(1);
    });

    it('accès haut déjà audité : rien n\'est touché, signalé', async () => {
        const { lieux, capModules } = await legacyCapitole();
        const pri = capModules().find(m => m.name.includes('PRI'))!;
        (pri.data as PMRFloorAdhesiveData).adhesives[0].status = FloorAdhesiveStatus.ToBeReplaced;
        const result = migrateRemovedPmrFloorAccessPoints(lieux);
        expect(result.changed).toBe(false);
        expect(result.keptAudited).toEqual(['Capitole — Accès Haut (PRI)']);
        expect(capModules()).toHaveLength(2);
    });
});
