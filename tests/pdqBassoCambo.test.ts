// tests/pdqBassoCambo.test.ts — Basso Cambo : plan 78×120 dibond fixé au grillage vers P+R2.
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../db';
import useAuditStore from '../store';
import { generateInitialLieuxDataAsync } from '../data/builder';
import { reconcilePlanQuartier } from '../utils/lieuxMigrations';
import { AuditModuleType, AdhesiveStatus, Lieu, PlanQuartierData } from '../types';

const DIBOND = 'pdq-78x120-dibond';
const mbc = (lieux: Lieu[]) => lieux.flatMap(l => l.modules).find(m => m.type === AuditModuleType.PLAN_QUARTIER && m.line === 'A' && (m.data as PlanQuartierData).stationName === 'Basso Cambo')!.data as PlanQuartierData;
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const dibonds = (d: PlanQuartierData) => d.occurrences.filter(o => o.modelId === DIBOND);
const boot = async () => {
    useAuditStore.setState({ lieux: [], isLoading: true, isAuthenticated: false, initError: null, selectedLieuId: null, selectedModuleId: null });
    await useAuditStore.getState().init();
    return useAuditStore.getState().lieux;
};
const pdqTotal = (lieux: Lieu[]) => lieux.flatMap(l => l.modules).filter(m => m.type === AuditModuleType.PLAN_QUARTIER && !m.isFuture && ['A', 'B', 'C', 'TELEO', 'AEROPORT'].includes(m.line as string))
    .reduce((s, m) => s + (m.data as PlanQuartierData).occurrences.length, 0);

describe('Basso Cambo — Dibond 78×120', () => {
    beforeEach(async () => {
        localStorage.clear();
        await db.lieux.clear(); await db.photos.clear(); await db.events.clear(); await db.signageReferences.clear();
    });

    it('installation neuve : 1 exemplaire Non contrôlé, localisation du grillage, sans doublon sur plusieurs démarrages', async () => {
        await boot();
        for (let i = 0; i < 3; i++) await boot();
        const d = mbc(clone(await db.lieux.toArray()));
        expect(dibonds(d)).toHaveLength(1);
        expect(dibonds(d)[0]).toMatchObject({ status: AdhesiveStatus.NotChecked, location: 'Fixé au grillage vers P+R2' });
        expect(d.occurrences.some(o => o.modelId === 'pem3d-120x80')).toBe(true); // existants non touchés
    });

    it('base existante avec constats terrain de septembre : exemplaires, constats, photos, historiques conservés ; dibond ajouté une seule fois', async () => {
        let lieux = clone((await reconcilePlanQuartier(await generateInitialLieuxDataAsync())).lieux);
        const d0 = mbc(lieux);
        // État d'avant : Basso Cambo déjà semé (sans le dibond), partiellement contrôlé.
        d0.occurrences = d0.occurrences.filter(o => o.modelId !== DIBOND);
        const sept = '2026-09-15T09:00:00.000Z';
        const existing = d0.occurrences.filter(o => o.modelId !== 'pdq-vitrophanie' || true);
        expect(existing.length).toBeGreaterThan(0);
        existing[0].status = AdhesiveStatus.OK; existing[0].comment = 'Contrôlé septembre'; existing[0].constatedAt = sept;
        existing[0].previousConstats = [{ status: AdhesiveStatus.Absent, constatedAt: '2026-08-01T00:00:00.000Z' }];
        existing[0].photos = [{ id: 'ph-inline', base64: 'x' }];
        d0.lastCheckedAt = sept;
        d0.seedMarkers = (d0.seedMarkers ?? []).filter(m => !m.includes(DIBOND));
        const before = clone(d0.occurrences);
        const lieuId = lieux.find(l => l.modules.some(m => m.type === AuditModuleType.PLAN_QUARTIER && m.data === d0))!.id;
        await db.lieux.bulkPut(lieux);
        await db.photos.add({ id: 'ph-sept', lieuId, moduleId: 'module-pdq-sta-a-1', itemId: existing[0].id, createdAt: sept } as any);

        for (let i = 0; i < 4; i++) await boot();
        const after = mbc(clone(await db.lieux.toArray()));
        expect(dibonds(after)).toHaveLength(1);
        expect(dibonds(after)[0]).toMatchObject({ status: AdhesiveStatus.NotChecked, location: 'Fixé au grillage vers P+R2' });
        // Aucune occurrence existante modifiée, supprimée ou dupliquée.
        for (const o of before) expect(clone(after.occurrences.find(x => x.id === o.id)), o.id).toEqual(o); // identique, champ pour champ
        expect(after.occurrences).toHaveLength(before.length + 1);
        expect(after.lastCheckedAt).toBe(sept);
        expect((await db.photos.get('ph-sept'))!.itemId).toBe(existing[0].id);
    });

    it('un dibond déjà relevé au terrain à Basso Cambo n\'est ni dupliqué ni modifié', async () => {
        let lieux = clone((await reconcilePlanQuartier(await generateInitialLieuxDataAsync())).lieux);
        const d0 = mbc(lieux);
        d0.occurrences = d0.occurrences.filter(o => o.modelId !== DIBOND);
        d0.occurrences.push({ id: 'terrain-dibond', modelId: DIBOND, status: AdhesiveStatus.ToBeReplaced, location: 'Grillage côté parking', comment: 'Rouillé', constatedAt: '2026-09-20T00:00:00.000Z', discoveredAt: '2026-09-20T00:00:00.000Z' });
        d0.seedMarkers = (d0.seedMarkers ?? []).filter(m => !m.includes(DIBOND));
        await db.lieux.bulkPut(lieux);
        for (let i = 0; i < 3; i++) await boot();
        const after = dibonds(mbc(clone(await db.lieux.toArray())));
        expect(after).toHaveLength(1);
        expect(after[0]).toMatchObject({ id: 'terrain-dibond', status: AdhesiveStatus.ToBeReplaced, location: 'Grillage côté parking', comment: 'Rouillé' });
    });

    it('suppression volontaire respectée : le dibond supprimé ne revient pas', async () => {
        await boot();
        const lieux = clone(await db.lieux.toArray());
        const d = mbc(lieux);
        d.occurrences = d.occurrences.filter(o => o.modelId !== DIBOND);
        await db.lieux.bulkPut(lieux);
        for (let i = 0; i < 3; i++) await boot();
        expect(dibonds(mbc(clone(await db.lieux.toArray())))).toHaveLength(0);
    });

    it('nouveau total PDQ en exploitation : 97 (96 + le dibond de Basso Cambo)', async () => {
        const lieux = await boot();
        expect(pdqTotal(lieux)).toBe(97);
    });
});
