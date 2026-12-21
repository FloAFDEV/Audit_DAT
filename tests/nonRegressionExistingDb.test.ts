// tests/nonRegressionExistingDb.test.ts
// Non-régression « base IndexedDB existante » : une base déjà utilisée (constats,
// photos, historiques, saisies manuelles, ancien Bagatelle, collisions Blagnac,
// CLB en service) traverse plusieurs démarrages réels du store (init) sans perte.
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../db';
import useAuditStore from '../store';
import { generateInitialLieuxDataAsync } from '../data/builder';
import { reconcilePlanQuartier } from '../utils/lieuxMigrations';
import { AuditModuleType, AdhesiveStatus, Lieu, PlanQuartierData, AuditModule } from '../types';

const isPdq = (m: AuditModule) => m.type === AuditModuleType.PLAN_QUARTIER;
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const pdqOf = (lieux: Lieu[], station: string, line: string) =>
    lieux.flatMap(l => l.modules).find(m => isPdq(m) && m.line === line && (m.data as PlanQuartierData).stationName === station)!.data as PlanQuartierData;

const boot = async () => {
    useAuditStore.setState({ lieux: [], isLoading: true, isAuthenticated: false, initError: null, selectedLieuId: null, selectedModuleId: null });
    await useAuditStore.getState().init();
};
const readLieux = async (): Promise<Lieu[]> => clone(await db.lieux.toArray());

describe('Base IndexedDB existante : aucune perte de données après plusieurs démarrages', () => {
    beforeEach(async () => {
        localStorage.clear();
        await db.lieux.clear(); await db.photos.clear(); await db.events.clear(); await db.signageReferences.clear();
    });

    it('constats, historiques, photos, saisies manuelles, autres modules : tout est conservé ; idempotent', async () => {
        // 1. Base « d'avant » : inventaire déjà semé, sans registre, ancien Bagatelle, collision Blagnac, CLB en service.
        let lieux = (await reconcilePlanQuartier(await generateInitialLieuxDataAsync())).lieux;
        lieux = clone(lieux);
        for (const m of lieux.flatMap(l => l.modules).filter(isPdq)) {
            const d = m.data as PlanQuartierData; delete d.seedMarkers; d.occurrences.forEach(o => delete o.seedKey);
        }
        const now = '2026-03-03T10:00:00.000Z';
        const bag = pdqOf(lieux, 'Bagatelle', 'A');
        bag.occurrences = [
            { id: 'bag-t1', modelId: 'pdq-78x100', status: AdhesiveStatus.OK, location: 'Totem', implantationContext: 'totem', comment: 'Relevé 03/03', constatedAt: now, discoveredAt: now, previousConstats: [{ status: AdhesiveStatus.Absent, constatedAt: '2026-01-01T00:00:00.000Z' }] },
            { id: 'bag-t2', modelId: 'pdq-78x100', status: AdhesiveStatus.NotChecked, location: 'Totem', implantationContext: 'totem', constatedAt: now, discoveredAt: now },
            { id: 'bag-asc', modelId: 'pdq-78x100', status: AdhesiveStatus.ToBeReplaced, location: 'Ascenseur extérieur', implantationContext: 'ascenseur-exterieur', comment: 'Décollé', constatedAt: now, discoveredAt: now },
        ];
        const rose = pdqOf(lieux, 'Roseraie', 'A').occurrences[0];
        rose.status = AdhesiveStatus.ToBeReplaced; rose.comment = 'Cadre fissuré';
        rose.previousConstats = [{ status: AdhesiveStatus.OK, constatedAt: '2026-01-01T00:00:00.000Z' }, { status: AdhesiveStatus.Absent, constatedAt: '2026-02-01T00:00:00.000Z' }];
        pdqOf(lieux, 'Mirail-Université', 'A').occurrences.push({ id: 'manuel-1', adHocLabel: 'Plan mural', adHocSupport: 'autre', status: AdhesiveStatus.Absent, comment: 'saisi terrain', constatedAt: now, discoveredAt: now });
        pdqOf(lieux, 'Fontaine-Lestang', 'A').lastCheckedAt = now; // contrôlée, aucun plan
        // Collision Blagnac côté ligne C (état d'avant la PR).
        const bla = lieux.find(l => l.modules.some(m => isPdq(m) && (m.data as PlanQuartierData).stationName === 'Blagnac' && m.line === 'C'))!;
        const cMod = bla.modules.find(m => isPdq(m) && m.line === 'C')!;
        cMod.id = 'module-pdq-sta-hub-bla'; (cMod.data as PlanQuartierData).id = 'pdq-data-sta-hub-bla';
        (cMod.data as PlanQuartierData).occurrences.push({ id: 'bla-c-1', modelId: 'pdq-78x100', status: AdhesiveStatus.OK, comment: 'relevé C', constatedAt: now, discoveredAt: now });
        // CLB « en service » comme dans les bases antérieures.
        for (const l of lieux.filter(l => ['Parc du Canal', 'Labège Madron'].includes(l.name))) for (const m of l.modules) if (m.line === 'B') m.isFuture = false;

        const pdqIdsBefore = new Map(lieux.flatMap(l => l.modules).filter(isPdq).map(m => [m.id, m]));
        const nonPdqBefore = new Map(lieux.flatMap(l => l.modules.filter(m => !isPdq(m)).map(m => [`${l.id}|${m.id}|${m.line}|${m.type}`, JSON.stringify(m)])));
        await db.lieux.bulkPut(lieux);
        const photoSpecs = [
            { id: 'ph-rose', moduleId: pdqOf(lieux, 'Roseraie', 'A').id, itemId: rose.id },
            { id: 'ph-bag', moduleId: lieux.flatMap(l => l.modules).find(m => isPdq(m) && (m.data as PlanQuartierData).stationName === 'Bagatelle' && m.line === 'A')!.id, itemId: 'bag-asc' },
            { id: 'ph-blac', moduleId: 'module-pdq-sta-hub-bla', itemId: 'bla-c-1' },
            { id: 'ph-autre', moduleId: 'module-pmr-inconnu', itemId: 'item-x' },
        ];
        const lieuOf = (mid: string) => lieux.find(l => l.modules.some(m => m.id === mid))?.id ?? bla.id;
        for (const p of photoSpecs) await db.photos.add({ ...p, lieuId: p.id === 'ph-blac' ? bla.id : lieuOf(p.moduleId), createdAt: now } as any);
        await db.photos.update('ph-rose', { moduleId: lieux.flatMap(l => l.modules).find(m => isPdq(m) && (m.data as PlanQuartierData).id === pdqOf(lieux, 'Roseraie', 'A').id)!.id });

        // 2. Plusieurs démarrages réels de l'application.
        await boot();
        const afterFirst = JSON.stringify(await readLieux());
        for (let i = 0; i < 3; i++) await boot();
        const after = await readLieux();
        expect(JSON.stringify(after)).toBe(afterFirst); // idempotent

        // 3. Aucune perte : mêmes lieux, mêmes modules.
        expect(after.length).toBe(lieux.length);
        const allAfter = after.flatMap(l => l.modules);
        for (const id of pdqIdsBefore.keys()) {
            if (id === 'module-pdq-sta-hub-bla') continue; // renommé (collision) : vérifié ci-dessous
            expect(allAfter.some(m => m.id === id), `module ${id}`).toBe(true);
        }
        // Constats / historiques / commentaires / saisies manuelles.
        const roseA = pdqOf(after, 'Roseraie', 'A').occurrences.find(o => o.id === rose.id)!;
        expect([roseA.status, roseA.comment, roseA.previousConstats?.length]).toEqual([AdhesiveStatus.ToBeReplaced, 'Cadre fissuré', 2]);
        expect(pdqOf(after, 'Mirail-Université', 'A').occurrences.map(o => o.id)).toEqual(['manuel-1']);
        expect(pdqOf(after, 'Fontaine-Lestang', 'A').occurrences).toEqual([]);
        expect(pdqOf(after, 'Fontaine-Lestang', 'A').lastCheckedAt).toBe(now);
        // Bagatelle : 3 plans, identifiants et constats conservés.
        const bagA = pdqOf(after, 'Bagatelle', 'A').occurrences;
        expect(bagA.map(o => o.id).sort()).toEqual(['bag-asc', 'bag-t1', 'bag-t2']);
        expect(bagA.find(o => o.id === 'bag-t1')).toMatchObject({ status: AdhesiveStatus.OK, comment: 'Relevé 03/03' });
        expect(bagA.find(o => o.id === 'bag-t1')!.previousConstats).toHaveLength(1);
        expect(bagA.find(o => o.id === 'bag-asc')).toMatchObject({ status: AdhesiveStatus.ToBeReplaced, comment: 'Décollé' });
        // Aucune occurrence en double sur tout le parc.
        const occIds = allAfter.filter(isPdq).flatMap(m => (m.data as PlanQuartierData).occurrences.map(o => o.id));
        expect(new Set(occIds).size).toBe(occIds.length);
        // Reynerie et La Vache complétées sans perte.
        expect(pdqOf(after, 'Reynerie', 'A').occurrences.length).toBe(1);
        expect(pdqOf(after, 'La Vache', 'B').occurrences.every(o => o.implantationContext === 'totem')).toBe(true);
        // Autres modules : strictement identiques (hors drapeau « futur » des CLB).
        for (const l of after) for (const m of l.modules.filter(x => !isPdq(x))) {
            const key = `${l.id}|${m.id}|${m.line}|${m.type}`;
            const was = nonPdqBefore.get(key);
            if (was === undefined) continue; // DAT Blagnac renommé
            if (m.isFuture && !JSON.parse(was).isFuture) continue; // CLB repassée en futur (voulu)
            expect(JSON.stringify(m), key).toBe(was);
        }
        // Collision Blagnac : identifiants uniques, occurrence conservée.
        const blaAfter = after.find(l => l.id === bla.id)!;
        const ids = blaAfter.modules.map(m => m.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(blaAfter.modules.filter(isPdq).some(m => (m.data as PlanQuartierData).occurrences.some(o => o.id === 'bla-c-1'))).toBe(true);
        // Photos : aucune perdue, chacune rattachée à un module qui porte bien son élément.
        const photos = await db.photos.toArray();
        expect(photos.map(p => p.id).sort()).toEqual(['ph-autre', 'ph-bag', 'ph-blac', 'ph-rose']);
        for (const p of photos.filter(p => p.id !== 'ph-autre')) {
            const mod = allAfter.find(m => m.id === p.moduleId);
            expect(mod, `module de ${p.id}`).toBeDefined();
            expect(isPdq(mod!) && (mod!.data as PlanQuartierData).occurrences.some(o => o.id === p.itemId), `élément de ${p.id}`).toBe(true);
        }
        // CLB : repassées en futur, sans toucher aux données.
        for (const l of after.filter(l => ['Parc du Canal', 'Labège Madron'].includes(l.name))) for (const m of l.modules.filter(m => m.line === 'B')) expect(m.isFuture).toBe(true);
    });
});
