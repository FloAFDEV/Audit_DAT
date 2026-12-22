// tests/pdqInventoryExhaustivity.test.ts — exhaustivité de l'inventaire PDQ
// (confirmation métier explicite) distincte de la progression des contrôles.
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../db';
import useAuditStore from '../store';
import { generateInitialLieuxDataAsync } from '../data/builder';
import { buildSignageReferencesSeed } from '../data/signage_seed';
import { reconcilePlanQuartier, seedPlanQuartierInitialInventory, PlanQuartierSeedReport } from '../utils/lieuxMigrations';
import { getModuleProgress } from '../utils/progressCalculators';
import { buildPatrimoineIndex } from '../utils/cockpit/patrimoineIndex';
import { buildLieuxCsvContent } from '../utils/csvExporter';
import { parseImportPayload, buildFullExportPayload } from '../utils/signageSerializer';
import { confirmInventory, reopenInventory, inventoryNeedsReconfirmation, inventoryLabel, isInventoryConfirmed } from '../utils/pdqInventory';
import { AuditModuleType, AdhesiveStatus, Lieu, PlanQuartierData, AuditModule } from '../types';

const refs = buildSignageReferencesSeed();
const DIBOND = 'pdq-78x120-dibond';
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const pdqModule = (lieux: Lieu[], station: string, line = 'A'): AuditModule =>
    lieux.flatMap(l => l.modules).find(m => m.type === AuditModuleType.PLAN_QUARTIER && m.line === line && (m.data as PlanQuartierData).stationName === station)!;
const pdq = (lieux: Lieu[], station: string, line = 'A') => pdqModule(lieux, station, line).data as PlanQuartierData;
const lieuOf = (lieux: Lieu[], station: string) => lieux.find(l => l.modules.some(m => m.type === AuditModuleType.PLAN_QUARTIER && (m.data as PlanQuartierData).stationName === station && m.line === 'A'))!;
const boot = async () => {
    useAuditStore.setState({ lieux: [], isLoading: true, isAuthenticated: false, initError: null, selectedLieuId: null, selectedModuleId: null });
    await useAuditStore.getState().init();
    return useAuditStore.getState().lieux;
};
const select = (lieux: Lieu[], station: string) => useAuditStore.setState({ selectedLieuId: lieuOf(lieux, station).id, selectedModuleId: pdqModule(lieux, station).id });
const dbPdq = async (station: string) => pdq(clone(await db.lieux.toArray()), station);
const total = (ls: Lieu[]) => ls.flatMap(l => l.modules).filter(m => m.type === AuditModuleType.PLAN_QUARTIER && !m.isFuture && ['A', 'B', 'C', 'TELEO', 'AEROPORT'].includes(m.line as string))
    .reduce((s, m) => s + (m.data as PlanQuartierData).occurrences.length, 0);

describe('Exhaustivité PDQ — défaut et bases existantes', () => {
    beforeEach(async () => {
        localStorage.clear();
        await db.lieux.clear(); await db.photos.clear(); await db.events.clear(); await db.signageReferences.clear();
    });

    it('aucune station n\'est exhaustive par défaut (installation neuve, plusieurs démarrages)', async () => {
        for (let i = 0; i < 3; i++) await boot();
        const mods = clone(await db.lieux.toArray()).flatMap(l => l.modules).filter(m => m.type === AuditModuleType.PLAN_QUARTIER);
        expect(mods.length).toBeGreaterThan(50);
        expect(mods.some(m => isInventoryConfirmed(m.data as PlanQuartierData))).toBe(false);
        expect(mods.some(m => (m.data as PlanQuartierData).inventoryHistory)).toBe(false);
    });

    it('ancienne action « aucun élément trouvé » : date et statut conservés, jamais convertie en exhaustivité', async () => {
        await boot();
        const lieux = clone(await db.lieux.toArray());
        const old = '2026-09-10T08:00:00.000Z';
        pdq(lieux, 'Bellefontaine').lastCheckedAt = old;
        await db.lieux.bulkPut(lieux);
        for (let i = 0; i < 4; i++) await boot();
        const d = await dbPdq('Bellefontaine');
        expect(d.lastCheckedAt).toBe(old);
        expect(d.inventoryConfirmedAt).toBeUndefined();
        expect(d.occurrences).toEqual([]);
        const m = pdqModule(clone(await db.lieux.toArray()), 'Bellefontaine');
        expect(getModuleProgress(m).statusText).toBe('Contrôlée — inventaire non confirmé');
        expect(getModuleProgress(m).percentage).toBe(100); // progression des contrôles inchangée
        expect(inventoryLabel(d)).toBe('Partiel');
    });

    it('station partiellement contrôlée : constats, photos, historiques conservés à travers confirmation / réouverture', async () => {
        await boot();
        const lieux = clone(await db.lieux.toArray());
        const d = pdq(lieux, 'Basso Cambo');
        const o = d.occurrences[0];
        o.status = AdhesiveStatus.OK; o.comment = 'Contrôlé septembre'; o.previousConstats = [{ status: AdhesiveStatus.Absent, constatedAt: '2026-08-01T00:00:00.000Z' }] as any;
        await db.lieux.bulkPut(lieux);
        await db.photos.add({ id: 'ph1', lieuId: lieuOf(lieux, 'Basso Cambo').id, moduleId: pdqModule(lieux, 'Basso Cambo').id, itemId: o.id, createdAt: '2026-09-01T00:00:00.000Z' } as any);
        const before = clone(d.occurrences);
        const l2 = await boot();
        select(l2, 'Basso Cambo');
        await useAuditStore.getState().handlePlanQuartierConfirmInventory();
        await useAuditStore.getState().handlePlanQuartierReopenInventory();
        const after = await dbPdq('Basso Cambo');
        expect(after.occurrences).toEqual(before);
        expect((await db.photos.get('ph1'))!.itemId).toBe(o.id);
    });
});

describe('Exhaustivité PDQ — confirmation, réouverture, historique', () => {
    beforeEach(async () => {
        localStorage.clear();
        await db.lieux.clear(); await db.photos.clear(); await db.events.clear(); await db.signageReferences.clear();
    });

    it('confirmation explicite : date posée, journalisée, aucune occurrence créée ; le total PDQ ne change pas', async () => {
        const lieux = await boot();
        const t0 = total(lieux);
        select(lieux, 'Bellefontaine');
        await useAuditStore.getState().handlePlanQuartierConfirmInventory();
        const d = await dbPdq('Bellefontaine');
        expect(d.inventoryConfirmedAt).toBeDefined();
        expect(d.occurrences).toEqual([]);
        expect(inventoryLabel(d)).toMatch(/^Confirmé exhaustif le \d{2}\/\d{2}\/\d{4}$/);
        expect(getModuleProgress(pdqModule(clone(await db.lieux.toArray()), 'Bellefontaine')).statusText).toBe('Aucun plan — inventaire confirmé exhaustif');
        expect(total(useAuditStore.getState().lieux)).toBe(t0);
        expect((await db.events.toArray()).some(e => e.entityType === 'planQuartierInventory' && /confirmé exhaustif/.test(e.summary))).toBe(true);
    });

    it('ajout d\'un exemplaire sur inventaire confirmé : réouverture automatique, historique conservé, à reconfirmer', async () => {
        const lieux = await boot();
        select(lieux, 'Basso Cambo');
        await useAuditStore.getState().handlePlanQuartierConfirmInventory('Recensement terrain complet');
        const confirmedAt = (await dbPdq('Basso Cambo')).inventoryConfirmedAt!;
        await useAuditStore.getState().handleAddPlanQuartierOccurrence({ modelId: 'pdq-78x100', location: 'Quai test' });
        const d = await dbPdq('Basso Cambo');
        expect(d.inventoryConfirmedAt).toBeUndefined();
        expect(d.inventoryHistory).toHaveLength(1);
        expect(d.inventoryHistory![0]).toMatchObject({ confirmedAt, reason: 'occurrence-added', note: 'Recensement terrain complet' });
        expect(inventoryNeedsReconfirmation(d)).toBe(true);
        expect(inventoryLabel(d)).toBe('Partiel (à reconfirmer)');
        expect((await db.events.toArray()).some(e => /rouvert \(exemplaire ajouté\)/.test(e.summary))).toBe(true);
        // reconfirmer efface l'état « à reconfirmer » sans effacer l'historique
        await useAuditStore.getState().handlePlanQuartierConfirmInventory();
        const d2 = await dbPdq('Basso Cambo');
        expect(d2.inventoryConfirmedAt).toBeDefined();
        expect(d2.inventoryHistory).toHaveLength(1);
        expect(inventoryNeedsReconfirmation(d2)).toBe(false);
    });

    it('retrait d\'un exemplaire sur inventaire confirmé : réévaluation (réouverture), sans restauration au redémarrage', async () => {
        const lieux = await boot();
        select(lieux, 'Basso Cambo');
        const dib = (await dbPdq('Basso Cambo')).occurrences.find(o => o.modelId === DIBOND)!;
        await useAuditStore.getState().handlePlanQuartierConfirmInventory();
        await useAuditStore.getState().handleRemovePlanQuartierOccurrence(dib.id);
        let d = await dbPdq('Basso Cambo');
        expect(d.inventoryConfirmedAt).toBeUndefined();
        expect(d.inventoryHistory![0].reason).toBe('occurrence-removed');
        for (let i = 0; i < 3; i++) await boot();
        d = await dbPdq('Basso Cambo');
        expect(d.occurrences.some(o => o.modelId === DIBOND)).toBe(false); // suppression volontaire respectée
    });

    it('réouverture manuelle : consignée, non « à reconfirmer » ; ajout sur station partielle ne touche à rien', async () => {
        const lieux = await boot();
        select(lieux, 'Bagatelle');
        await useAuditStore.getState().handleAddPlanQuartierOccurrence({ modelId: 'pdq-78x100', location: 'Autre' });
        expect((await dbPdq('Bagatelle')).inventoryHistory).toBeUndefined();
        await useAuditStore.getState().handlePlanQuartierConfirmInventory();
        await useAuditStore.getState().handlePlanQuartierReopenInventory();
        const d = await dbPdq('Bagatelle');
        expect(d.inventoryHistory).toHaveLength(1);
        expect(d.inventoryHistory![0].reason).toBe('manual');
        expect(inventoryNeedsReconfirmation(d)).toBe(false);
    });

    it('utilitaires : réinitialisation consignée, reopen no-op si non confirmé', () => {
        const d: PlanQuartierData = { id: 'x', stationName: 'S', stationCode: 'S', occurrences: [], comment: '' };
        expect(reopenInventory(d, '2026-01-01T00:00:00.000Z', 'reset')).toBe(false);
        confirmInventory(d, '2026-02-01T00:00:00.000Z');
        expect(reopenInventory(d, '2026-03-01T00:00:00.000Z', 'reset')).toBe(true);
        expect(d.inventoryHistory![0]).toMatchObject({ confirmedAt: '2026-02-01T00:00:00.000Z', reason: 'reset' });
    });
});

describe('Exhaustivité PDQ — semis, imports, stats, CSV', () => {
    beforeEach(async () => {
        localStorage.clear();
        await db.lieux.clear(); await db.photos.clear(); await db.events.clear(); await db.signageReferences.clear();
    });

    it('semis : une station confirmée exhaustive n\'est jamais enrichie en silence (conflit journalisé)', async () => {
        let lieux = clone((await reconcilePlanQuartier(await generateInitialLieuxDataAsync())).lieux);
        const d = pdq(lieux, 'Basso Cambo');
        d.occurrences = d.occurrences.filter(o => o.modelId !== DIBOND);
        d.seedMarkers = (d.seedMarkers ?? []).filter(m => !m.includes(DIBOND));
        confirmInventory(d, '2026-10-01T00:00:00.000Z');
        const report: PlanQuartierSeedReport = { conflicts: [] } as any;
        for (let i = 0; i < 3; i++) seedPlanQuartierInitialInventory(lieux, report);
        expect(pdq(lieux, 'Basso Cambo').occurrences.some(o => o.modelId === DIBOND)).toBe(false);
        expect(report.conflicts.some(c => c.stationName === 'Basso Cambo')).toBe(true);
        expect(pdq(lieux, 'Basso Cambo').inventoryConfirmedAt).toBe('2026-10-01T00:00:00.000Z');
    });

    it('protection du semis par lastCheckedAt (anciennes stations vides) : jamais exhaustive, aucune perte ni création', async () => {
        let lieux = clone((await reconcilePlanQuartier(await generateInitialLieuxDataAsync())).lieux);
        const old = '2026-09-12T10:00:00.000Z';
        const d = pdq(lieux, 'Reynerie');
        d.occurrences = []; d.lastCheckedAt = old; d.comment = 'rien vu en septembre';
        delete d.seedMarkers; // base antérieure au registre : le semis réévalue la station
        const others = clone(lieux.filter(l => l.name !== 'Reynerie'));
        const report: PlanQuartierSeedReport = { conflicts: [] } as any;
        for (let i = 0; i < 3; i++) seedPlanQuartierInitialInventory(lieux, report);
        for (let i = 0; i < 3; i++) lieux = (await reconcilePlanQuartier(lieux)).lieux;
        const after = pdq(lieux, 'Reynerie');
        expect(after.occurrences).toEqual([]);              // aucune création automatique
        expect(after.lastCheckedAt).toBe(old);               // date conservée
        expect(after.comment).toBe('rien vu en septembre');  // commentaire conservé
        expect(after.inventoryConfirmedAt).toBeUndefined();  // jamais exhaustive
        expect(isInventoryConfirmed(after)).toBe(false);
        expect(inventoryLabel(after)).toBe('Partiel');
        expect(getModuleProgress(pdqModule(lieux, 'Reynerie')).statusText).toBe('Contrôlée — inventaire non confirmé');
        expect(report.conflicts.some(c => c.stationName === 'Reynerie')).toBe(true); // signalé, jamais résolu en silence
        expect(clone(lieux.filter(l => l.name !== 'Reynerie'))).toEqual(others);      // aucun autre patrimoine modifié
    });

    it('import d\'une ancienne sauvegarde : partiel ; export courant : confirmation et historique réimportés à l\'identique', async () => {
        const lieux = await boot();
        const oldJson = JSON.stringify({ exportDate: new Date().toISOString(), formatVersion: 2, data: clone(lieux), signageReferences: refs });
        const parsed = parseImportPayload(oldJson);
        expect(parsed.lieux.flatMap(l => l.modules).some(m => m.type === AuditModuleType.PLAN_QUARTIER && isInventoryConfirmed(m.data as PlanQuartierData))).toBe(false);

        select(lieux, 'Basso Cambo');
        await useAuditStore.getState().handlePlanQuartierConfirmInventory('ok');
        select(lieux, 'Bagatelle');
        await useAuditStore.getState().handlePlanQuartierConfirmInventory();
        await useAuditStore.getState().handlePlanQuartierReopenInventory();
        const payload = await buildFullExportPayload();
        let re = parseImportPayload(JSON.stringify(payload)).lieux;
        for (let i = 0; i < 2; i++) re = (await reconcilePlanQuartier(re)).lieux;
        expect(pdq(re, 'Basso Cambo').inventoryConfirmedAt).toBe((await dbPdq('Basso Cambo')).inventoryConfirmedAt);
        expect(pdq(re, 'Basso Cambo').inventoryNote).toBe('ok');
        expect(pdq(re, 'Bagatelle').inventoryHistory).toEqual((await dbPdq('Bagatelle')).inventoryHistory);
        expect(total(re)).toBe(total(useAuditStore.getState().lieux));
    });

    it('statistiques : le patrimoine ne dépend que des occurrences réelles (confirmation sans effet)', async () => {
        const lieux = await boot();
        const before = [...buildPatrimoineIndex(lieux, refs).byReference.values()].reduce((s, u) => s + u.installedCount, 0);
        select(lieux, 'Basso Cambo');
        await useAuditStore.getState().handlePlanQuartierConfirmInventory();
        const after = [...buildPatrimoineIndex(useAuditStore.getState().lieux, refs).byReference.values()].reduce((s, u) => s + u.installedCount, 0);
        expect(after).toBe(before);
    });

    it('CSV : colonne finale « Inventaire station » (partiel / confirmé avec date / station commune)', async () => {
        const lieux = clone(await boot());
        pdq(lieux, 'Basso Cambo').inventoryConfirmedAt = '2026-10-01T00:00:00.000Z';
        const csv = buildLieuxCsvContent(lieux, refs)!;
        const rows = csv.split('\n');
        const header = rows[0].replace('\uFEFF', '').split(',');
        expect(header[header.length - 1]).toBe('Inventaire station');
        const mbc = rows.filter(r => r.includes(',Basso Cambo,Plans de quartier,A,'));
        expect(mbc.length).toBeGreaterThan(0);
        expect(mbc.every(r => r.trimEnd().endsWith('Confirmé exhaustif le 01/10/2026'))).toBe(true);
        const bell = rows.filter(r => r.includes(',Bellefontaine,Plans de quartier,A,'));
        expect(bell.length).toBeGreaterThan(0);
        expect(bell.every(r => r.trimEnd().endsWith('Partiel') && r.includes('Non renseigné'))).toBe(true);
        const jj = rows.filter(r => r.includes(',Jean-Jaurès,Plans de quartier,B,'));
        expect(jj.length).toBeGreaterThan(0);
        expect(jj.every(r => r.trimEnd().endsWith('Recensé sur la ligne A'))).toBe(true);
    });
});
