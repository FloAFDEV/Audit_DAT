// tests/planQuartierReconciliation.test.ts
// =================================================================
// Plans de quartier — visibilité des stations sans exemplaire, Bagatelle,
// suppressions volontaires, stations contrôlées sans plan, bases antérieures
// et sauvegardes anciennes, Blagnac (ligne C), extension B (CLB) future.
// Tout est non destructif et idempotent : plusieurs démarrages successifs.
// =================================================================
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../db';
import useAuditStore, { migrateLineBExtensionFuture } from '../store';
import { generateInitialLieuxDataAsync } from '../data/builder';
import { buildSignageReferencesSeed } from '../data/signage_seed';
import { buildPatrimoineIndex } from '../utils/cockpit/patrimoineIndex';
import { getModuleProgress } from '../utils/progressCalculators';
import {
    reconcilePlanQuartier, seedPlanQuartierInitialInventory, logPlanQuartierSeedReport, relinkPhotosToModule,
    BLAGNAC_PDQ_LEGACY_MODULE_ID, BLAGNAC_PDQ_LINE_C_MODULE_ID, PlanQuartierSeedReport,
} from '../utils/lieuxMigrations';
import { PLAN_QUARTIER_INITIAL_INVENTORY } from '../data/planQuartierInitialInventory';
import { LINE_A_STATIONS, LINE_B_STATIONS, LINE_C_STATIONS } from '../data/stations';
import { AuditModuleType, AdhesiveStatus, Lieu, PlanQuartierData, ModeData, AuditModule } from '../types';
import { parseImportPayload, buildFullExportPayload } from '../utils/signageSerializer';

const pdqModule = (lieux: Lieu[], station: string, line: string): AuditModule =>
    lieux.flatMap(l => l.modules).find(m => m.type === AuditModuleType.PLAN_QUARTIER && m.line === line
        && (m.data as PlanQuartierData).stationName === station)!;
const pdq = (lieux: Lieu[], station: string, line: string) => pdqModule(lieux, station, line).data as PlanQuartierData;
const refs = buildSignageReferencesSeed();

const freshSeeded = async () => {
    const lieux = await generateInitialLieuxDataAsync();
    seedPlanQuartierInitialInventory(lieux);
    return lieux;
};
/** Base installée avant le registre de semis : aucun seedKey ni seedMarkers. */
const asLegacy = (lieux: Lieu[]): Lieu[] => {
    const copy: Lieu[] = JSON.parse(JSON.stringify(lieux));
    for (const m of copy.flatMap(l => l.modules)) {
        if (m.type !== AuditModuleType.PLAN_QUARTIER) continue;
        const d = m.data as PlanQuartierData;
        delete d.seedMarkers;
        for (const o of d.occurrences) delete o.seedKey;
    }
    return copy;
};
/** Ancien inventaire de Bagatelle : 2 plans « Totem » + 1 « Ascenseur extérieur ». */
const withOldBagatelle = (lieux: Lieu[]): Lieu[] => {
    const d = pdq(lieux, 'Bagatelle', 'A');
    const now = new Date().toISOString();
    const mk = (id: string, location: string, ctx: 'totem' | 'ascenseur-exterieur') => ({
        id, modelId: 'pdq-78x100', status: AdhesiveStatus.NotChecked, location, implantationContext: ctx, constatedAt: now, discoveredAt: now,
    });
    d.occurrences = [mk('old-t1', 'Totem', 'totem'), mk('old-t2', 'Totem', 'totem'), mk('old-asc', 'Ascenseur extérieur', 'ascenseur-exterieur')];
    return lieux;
};
const resetDb = async () => {
    localStorage.clear();
    await db.lieux.clear();
    await db.signageReferences.clear();
    await db.events.clear();
    await db.photos.clear();
    useAuditStore.setState({ lieux: [], isLoading: true, isAuthenticated: false, initError: null, selectedLieuId: null, selectedModuleId: null });
};
const startApp = async () => { await useAuditStore.getState().init(); return useAuditStore.getState().lieux; };

describe('Visibilité : toutes les stations ont un module Plans de quartier', () => {
    it('A 18, B 22 (20 + CLB), C 21 — y compris sans aucun exemplaire', async () => {
        const lieux = await freshSeeded();
        const count = (line: string) => lieux.flatMap(l => l.modules).filter(m => m.type === AuditModuleType.PLAN_QUARTIER && m.line === line).length;
        expect([count('A'), count('B'), count('C')]).toEqual([18, 22, 21]);
        expect(LINE_A_STATIONS).toHaveLength(18);
        expect(LINE_B_STATIONS).toHaveLength(22);
        expect(LINE_C_STATIONS).toHaveLength(21);
    });

    it('« Non renseigné » (jamais vérifié) ≠ « Contrôlée, aucun plan » ; aucun exemplaire fictif', async () => {
        const lieux = await freshSeeded();
        for (const name of ['Bellefontaine', 'Reynerie', 'Mirail-Université', 'Fontaine-Lestang']) {
            const m = pdqModule(lieux, name, 'A');
            expect((m.data as PlanQuartierData).occurrences).toEqual([]);
            expect(getModuleProgress(m).statusText).toBe('Non renseigné');
            expect(getModuleProgress(m).percentage).toBe(0);
        }
        const checked = pdqModule(lieux, 'Bellefontaine', 'A');
        (checked.data as PlanQuartierData).lastCheckedAt = new Date().toISOString();
        expect(getModuleProgress(checked).statusText).toBe('Contrôlée — aucun plan de quartier');
        expect(getModuleProgress(checked).percentage).toBe(100);
        // Une station avec exemplaires n'est jamais « Non renseigné ».
        expect(getModuleProgress(pdqModule(lieux, 'Bagatelle', 'A')).statusText).not.toBe('Non renseigné');
    });

    it('les stations non renseignées ne sont jamais comptées comme équipements', async () => {
        const lieux = await freshSeeded();
        const index = buildPatrimoineIndex(lieux, refs);
        const total = lieux.flatMap(l => l.modules).filter(m => m.type === AuditModuleType.PLAN_QUARTIER && !m.isFuture)
            .reduce((s, m) => s + (m.data as PlanQuartierData).occurrences.filter(o => o.modelId).length, 0);
        expect([...index.byReference.values()].filter(u => refs.find(r => r.id === u.referenceId)?.auditType === 'PDQ').reduce((s, u) => s + u.installedCount, 0)).toBe(total);
        expect(index.implantations.some(i => i.lieuName === 'Bellefontaine' && i.moduleName === 'Plans de quartier')).toBe(false);
    });
});

describe('Ajout d\'un premier plan depuis une station vide', () => {
    beforeEach(resetDb);
    it('crée UN exemplaire Non contrôlé, sans rien d\'autre, et reste après redémarrage', async () => {
        let lieux = await startApp();
        const lieu = lieux.find(l => l.name === 'Bellefontaine')!;
        const module = lieu.modules.find(m => m.type === AuditModuleType.PLAN_QUARTIER)!;
        useAuditStore.setState({ selectedLieuId: lieu.id, selectedModuleId: module.id });
        const created = await useAuditStore.getState().handleAddPlanQuartierOccurrence({ modelId: 'pdq-78x100' });
        expect(created.status).toBe(AdhesiveStatus.NotChecked);
        for (let i = 0; i < 3; i++) {
            useAuditStore.setState({ lieux: [], isLoading: true });
            lieux = await startApp();
        }
        const data = pdq(lieux, 'Bellefontaine', 'A');
        expect(data.occurrences.map(o => o.modelId)).toEqual(['pdq-78x100']);
        expect(data.occurrences[0].id).toBe(created.id);
        expect(getModuleProgress(pdqModule(lieux, 'Bellefontaine', 'A')).statusText).not.toBe('Non renseigné');
    });
});

describe('Bagatelle : 2 plans (1 classique + 1 sur caisson), 2 totems physiques non déduits', () => {
    it('installation neuve : 2 plans, contexte « ascenseur-exterieur » conservé, aucun contexte affirmé pour le classique', async () => {
        const d = pdq(await freshSeeded(), 'Bagatelle', 'A');
        expect(d.occurrences).toHaveLength(2);
        expect(d.occurrences.map(o => o.implantationContext)).toEqual([undefined, 'ascenseur-exterieur']);
        expect(d.occurrences.every(o => o.status === AdhesiveStatus.NotChecked)).toBe(true);
    });

    it('base existante (2 totems + 1 ascenseur, vierges) : ramenée à 2 plans, idempotent sur plusieurs démarrages', async () => {
        let lieux = asLegacy(withOldBagatelle(await generateInitialLieuxDataAsync()));
        for (let i = 0; i < 4; i++) {
            const r = await reconcilePlanQuartier(lieux);
            lieux = r.lieux;
        }
        const d = pdq(lieux, 'Bagatelle', 'A');
        expect(d.occurrences).toHaveLength(2);
        expect(d.occurrences.filter(o => o.implantationContext === 'ascenseur-exterieur')).toHaveLength(1);
        expect(d.occurrences.filter(o => o.implantationContext === 'totem')).toHaveLength(0);
        expect(d.occurrences.find(o => o.id === 'old-asc')).toBeDefined();
    });

    it('jamais de suppression automatique d\'un plan déjà constaté : conservé, conflit signalé au journal (une seule fois)', async () => {
        await resetDb();
        let lieux = asLegacy(withOldBagatelle(await generateInitialLieuxDataAsync()));
        const d0 = pdq(lieux, 'Bagatelle', 'A');
        d0.occurrences[0].status = AdhesiveStatus.OK;
        d0.occurrences[1].comment = 'Vu sur le totem nord';
        for (let i = 0; i < 3; i++) {
            const r = await reconcilePlanQuartier(lieux);
            lieux = r.lieux;
            await logPlanQuartierSeedReport(r.seedReport);
        }
        const d = pdq(lieux, 'Bagatelle', 'A');
        expect(d.occurrences).toHaveLength(3);
        expect(d.occurrences[0].status).toBe(AdhesiveStatus.OK);
        expect(d.occurrences[1].comment).toBe('Vu sur le totem nord');
        const events = (await db.events.toArray()).filter(e => e.entityId === 'pdq-seed-bagatelle-3-plans');
        expect(events).toHaveLength(1);
    });

    it('un plan ajouté ensuite sur le terrain n\'est jamais retiré par la correction', async () => {
        let lieux = (await reconcilePlanQuartier(asLegacy(withOldBagatelle(await generateInitialLieuxDataAsync())))).lieux;
        const d = pdq(lieux, 'Bagatelle', 'A');
        const now = new Date().toISOString();
        d.occurrences.push({ id: 'ajout-terrain-1', modelId: 'pdq-78x100', status: AdhesiveStatus.NotChecked, location: 'Totem', implantationContext: 'totem', constatedAt: now, discoveredAt: now });
        d.occurrences.push({ id: 'ajout-terrain-2', modelId: 'pdq-78x100', status: AdhesiveStatus.NotChecked, location: 'Totem', implantationContext: 'totem', constatedAt: now, discoveredAt: now });
        for (let i = 0; i < 3; i++) lieux = (await reconcilePlanQuartier(lieux)).lieux;
        expect(pdq(lieux, 'Bagatelle', 'A').occurrences.map(o => o.id)).toEqual(expect.arrayContaining(['ajout-terrain-1', 'ajout-terrain-2']));
        expect(pdq(lieux, 'Bagatelle', 'A').occurrences).toHaveLength(4);
    });
});

describe('Suppressions volontaires et stations contrôlées', () => {
    beforeEach(resetDb);

    it('un plan supprimé volontairement ne réapparaît JAMAIS (plusieurs démarrages)', async () => {
        let lieux = await startApp();
        const lieu = lieux.find(l => l.name === 'Roseraie')!;
        const module = lieu.modules.find(m => m.type === AuditModuleType.PLAN_QUARTIER)!;
        const occ = (module.data as PlanQuartierData).occurrences[0];
        expect((module.data as PlanQuartierData).occurrences).toHaveLength(1);
        useAuditStore.setState({ selectedLieuId: lieu.id, selectedModuleId: module.id });
        await useAuditStore.getState().handleRemovePlanQuartierOccurrence(occ.id);
        for (let i = 0; i < 4; i++) {
            useAuditStore.setState({ lieux: [], isLoading: true });
            lieux = await startApp();
        }
        expect(pdq(lieux, 'Roseraie', 'A').occurrences).toEqual([]);
        expect(pdq(await db.lieux.toArray(), 'Roseraie', 'A').occurrences).toEqual([]);
    });

    it('une suppression partielle ne décale pas l\'alignement des exemplaires restants', async () => {
        let lieux = await startApp();
        const lieu = lieux.find(l => l.name === 'Esquirol')!;
        const module = lieu.modules.find(m => m.type === AuditModuleType.PLAN_QUARTIER)!;
        const [first, second] = (module.data as PlanQuartierData).occurrences;
        expect(first.seedKey).not.toBe(second.seedKey);
        useAuditStore.setState({ selectedLieuId: lieu.id, selectedModuleId: module.id });
        await useAuditStore.getState().handleRemovePlanQuartierOccurrence(first.id);
        useAuditStore.setState({ lieux: [], isLoading: true });
        lieux = await startApp();
        const rest = pdq(lieux, 'Esquirol', 'A').occurrences;
        expect(rest.map(o => o.id)).toEqual([second.id]);
    });

    it('station contrôlée sans plan : jamais alimentée par l\'inventaire — conflit signalé', async () => {
        const lieux = await generateInitialLieuxDataAsync();
        const d = pdq(lieux, 'Mermoz', 'A');
        d.lastCheckedAt = new Date().toISOString(); // contrôlée, aucun plan
        const report: PlanQuartierSeedReport = { conflicts: [] };
        for (let i = 0; i < 3; i++) seedPlanQuartierInitialInventory(lieux, report);
        expect(d.occurrences).toEqual([]);
        expect(report.conflicts.some(c => c.stationName === 'Mermoz')).toBe(true);
        await resetDb();
        await logPlanQuartierSeedReport(report);
        await logPlanQuartierSeedReport(report);
        const logged = (await db.events.toArray()).filter(e => e.entityLabel === 'Mermoz' && String(e.entityId).startsWith('pdq-seed-'));
        expect(logged).toHaveLength(new Set(report.conflicts.filter(c => c.stationName === 'Mermoz').map(c => c.id)).size);
    });
});

describe('Bases antérieures, sauvegardes anciennes, imports', () => {
    it('base antérieure (sans registre) : ni doublon ni perte, constats / commentaires / historiques conservés, idempotent', async () => {
        // Référence : base déjà réconciliée (migration caisses auto incluse), puis dépouillée du registre.
        const reference = (await reconcilePlanQuartier(await freshSeeded())).lieux;
        let lieux = asLegacy(reference);
        const ro = pdq(lieux, 'Roseraie', 'A').occurrences[0];
        ro.status = AdhesiveStatus.ToBeReplaced; ro.comment = 'Cadre fissuré'; ro.previousConstats = [{ status: AdhesiveStatus.OK, constatedAt: '2026-01-01T00:00:00.000Z' }];
        const perso = pdq(lieux, 'Reynerie', 'A');
        perso.occurrences.push({ id: 'perso-1', adHocLabel: 'Plan mural', adHocSupport: 'autre', status: AdhesiveStatus.Absent, comment: 'saisi terrain', constatedAt: '2026-02-02T00:00:00.000Z', discoveredAt: '2026-02-02T00:00:00.000Z' });
        const before = JSON.stringify(lieux.flatMap(l => l.modules).filter(m => m.type === AuditModuleType.PLAN_QUARTIER).map(m => (m.data as PlanQuartierData).occurrences.map(o => [o.id, o.status, o.comment, o.location, o.previousConstats])));
        const sizes: number[] = [];
        for (let i = 0; i < 4; i++) {
            lieux = (await reconcilePlanQuartier(lieux)).lieux;
            sizes.push(lieux.flatMap(l => l.modules).filter(m => m.type === AuditModuleType.PLAN_QUARTIER).reduce((s, m) => s + (m.data as PlanQuartierData).occurrences.length, 0));
        }
        expect(new Set(sizes).size).toBe(1);
        const after = JSON.stringify(lieux.flatMap(l => l.modules).filter(m => m.type === AuditModuleType.PLAN_QUARTIER).map(m => (m.data as PlanQuartierData).occurrences.map(o => [o.id, o.status, o.comment, o.location, o.previousConstats])));
        if (after.replace(/"[0-9a-f-]{36}"/g, '"id"') !== before.replace(/"[0-9a-f-]{36}"/g, '"id"')) {
            const A = JSON.parse(before), B = JSON.parse(after);
            A.forEach((m: any, i: number) => { if (JSON.stringify(m).replace(/"[0-9a-f-]{36}"/g,'')!==JSON.stringify(B[i]).replace(/"[0-9a-f-]{36}"/g,'')) console.log('DIFF', i, JSON.stringify(m), '=>', JSON.stringify(B[i])); });
        }
        expect(after.replace(/"[0-9a-f-]{36}"/g, '"id"')).toBe(before.replace(/"[0-9a-f-]{36}"/g, '"id"'));
        const rose = pdq(lieux, 'Roseraie', 'A').occurrences[0];
        expect([rose.status, rose.comment, rose.previousConstats?.length]).toEqual([AdhesiveStatus.ToBeReplaced, 'Cadre fissuré', 1]);
        expect(pdq(lieux, 'Reynerie', 'A').occurrences.map(o => o.id)).toEqual(['perso-1']);
        // Chaque plan catalogué issu de l'inventaire est rattaché à son emplacement, une seule fois.
        const keys = lieux.flatMap(l => l.modules).filter(m => m.type === AuditModuleType.PLAN_QUARTIER)
            .flatMap(m => (m.data as PlanQuartierData).occurrences.map(o => o.seedKey).filter(Boolean));
        expect(new Set(keys).size).toBe(keys.length);
    });

    it('saisie manuelle dans une station vide puis inventaire enrichi : jamais écrasée ni dupliquée', async () => {
        let lieux = (await reconcilePlanQuartier(await generateInitialLieuxDataAsync())).lieux;
        const d = pdq(lieux, 'Bellefontaine', 'A');
        const now = new Date().toISOString();
        d.occurrences.push({ id: 'saisie-1', modelId: 'pdq-78x100', location: 'Sortie nord', status: AdhesiveStatus.NotChecked, constatedAt: now, discoveredAt: now });
        for (let i = 0; i < 3; i++) lieux = (await reconcilePlanQuartier(lieux)).lieux;
        expect(pdq(lieux, 'Bellefontaine', 'A').occurrences).toHaveLength(1);
        expect(pdq(lieux, 'Bellefontaine', 'A').occurrences[0].location).toBe('Sortie nord');
    });

    it('ancienne sauvegarde (export sans registre) : import → même résultat qu\'une base antérieure, sans doublon', async () => {
        const reference = (await reconcilePlanQuartier(await freshSeeded())).lieux;
        const legacyJson = JSON.stringify({ exportDate: new Date().toISOString(), formatVersion: 2, data: asLegacy(withOldBagatelle(reference)), signageReferences: refs });
        const parsed = parseImportPayload(legacyJson);
        expect(parsed.lieux).toBeDefined();
        let lieux = parsed.lieux;
        for (let i = 0; i < 3; i++) lieux = (await reconcilePlanQuartier(lieux)).lieux;
        expect(pdq(lieux, 'Bagatelle', 'A').occurrences).toHaveLength(2);
        const total = (ls: Lieu[]) => ls.flatMap(l => l.modules).filter(m => m.type === AuditModuleType.PLAN_QUARTIER).reduce((s, m) => s + (m.data as PlanQuartierData).occurrences.length, 0);
        // La référence porte l'ancien Bagatelle (3 plans, 1 vierge en trop) : un plan de moins après correction.
        expect(total(lieux)).toBe(total(reference) - 1);
    });

    it('un export courant se réimporte à l\'identique (registre inclus) puis reste stable', async () => {
        await resetDb();
        const lieux = await startApp();
        const payload = await buildFullExportPayload();
        const again = parseImportPayload(JSON.stringify(payload));
        let relieux = again.lieux;
        for (let i = 0; i < 3; i++) relieux = (await reconcilePlanQuartier(relieux)).lieux;
        const counts = (ls: Lieu[]) => Object.fromEntries(ls.flatMap(l => l.modules).filter(m => m.type === AuditModuleType.PLAN_QUARTIER).map(m => [m.id, (m.data as PlanQuartierData).occurrences.length]));
        expect(counts(relieux)).toEqual(counts(lieux));
    });
});

describe('Correspondances (Jean-Jaurès, La Vache, François Verdier, Marengo-SNCF / Matabiau, Labège Madron)', () => {
    it('un lieu partagé porte un module par ligne ; aucune occurrence dupliquée ni double comptage', async () => {
        const lieux = await freshSeeded();
        const lineOf = (lieu: string) => lieux.find(l => l.name === lieu)!.modules.filter(m => m.type === AuditModuleType.PLAN_QUARTIER).map(m => m.line).sort();
        expect(lineOf('Jean-Jaurès')).toEqual(['A', 'B']);
        expect(lineOf('La Vache')).toEqual(['B', 'C']);
        expect(lineOf('François Verdier')).toEqual(['B', 'C']);
        expect(lineOf('Marengo-SNCF')).toEqual(['A', 'C']);
        expect(lineOf('Labège Madron')).toEqual(['B', 'C']);
        // Plans mutualisés de Jean-Jaurès : rattachés à UNE seule ligne (A), jamais recopiés sur B.
        expect(pdq(lieux, 'Jean-Jaurès', 'A').occurrences.length).toBe(7);
        expect(pdq(lieux, 'Jean-Jaurès', 'B').occurrences).toEqual([]);
        const ids = lieux.flatMap(l => l.modules).filter(m => m.type === AuditModuleType.PLAN_QUARTIER).flatMap(m => (m.data as PlanQuartierData).occurrences.map(o => o.id));
        expect(new Set(ids).size).toBe(ids.length);
        // Aucun lieu partagé n'est compté deux fois : le patrimoine = somme des occurrences en exploitation.
        const index = buildPatrimoineIndex(lieux, refs);
        const jj = index.implantations.filter(i => i.lieuName === 'Jean-Jaurès' && ['pdq-78x100', 'pdq-78x120', 'pdq-vitrophanie'].includes(i.referenceId));
        expect(jj).toHaveLength(6);
    });

    it('stations futures (C, CLB) : modules présents et préparables, aucun exemplaire, hors du patrimoine d\'exploitation', async () => {
        const lieux = await freshSeeded();
        const futures = lieux.flatMap(l => l.modules).filter(m => m.type === AuditModuleType.PLAN_QUARTIER && m.isFuture && ['B', 'C'].includes(m.line as string));
        expect(futures).toHaveLength(2 + 21);
        expect(futures.every(m => (m.data as PlanQuartierData).occurrences.length === 0)).toBe(true);
        const index = buildPatrimoineIndex(lieux, refs);
        expect(index.implantations.some(i => ['C'].includes(i.line))).toBe(false);
        expect(index.implantations.some(i => i.line === 'B' && ['Parc du Canal', 'Labège Madron'].includes(i.lieuName))).toBe(false);
    });

    it('l\'inventaire initial ne cible que des stations existantes (aucune station inventée)', () => {
        const names = new Set([...LINE_A_STATIONS, ...LINE_B_STATIONS, ...LINE_C_STATIONS].map(s => s.name));
        const known = new Set(['Empalot', 'Aéroport Toulouse Blagnac', 'Université Paul-Sabatier']);
        for (const e of PLAN_QUARTIER_INITIAL_INVENTORY.filter(e => ['A', 'B', 'C'].includes(e.line))) expect(names.has(e.stationName) || known.has(e.stationName)).toBe(true);
    });
});

describe('Blagnac — ligne C : identifiants uniques', () => {
    const blagnacPdq = (lieux: Lieu[]) => lieux.flatMap(l => l.modules).filter(m => m.type === AuditModuleType.PLAN_QUARTIER && (m.data as PlanQuartierData).stationName === 'Blagnac');

    it('installation neuve : le module de la ligne C a ses propres identifiants ; T1 et LAE inchangés', async () => {
        const mods = blagnacPdq(await generateInitialLieuxDataAsync());
        const byLine = Object.fromEntries(mods.map(m => [m.line, m]));
        expect(byLine.C.id).toBe(BLAGNAC_PDQ_LINE_C_MODULE_ID);
        expect((byLine.C.data as PlanQuartierData).id).toBe('pdq-data-sta-hub-bla-c');
        expect(byLine.TRAM.id).toBe(BLAGNAC_PDQ_LEGACY_MODULE_ID);
        expect(byLine.AEROPORT.id).toBe(BLAGNAC_PDQ_LEGACY_MODULE_ID);
    });

    it('base existante : seul le module C est renommé ; exemplaires, historique et photos suivent ; idempotent ; T1/LAE intacts', async () => {
        await resetDb();
        const fresh = await generateInitialLieuxDataAsync();
        const legacy: Lieu[] = JSON.parse(JSON.stringify(fresh));
        const mods = blagnacPdq(legacy);
        const c = mods.find(m => m.line === 'C')!;
        c.id = BLAGNAC_PDQ_LEGACY_MODULE_ID; (c.data as PlanQuartierData).id = 'pdq-data-sta-hub-bla';
        const now = new Date().toISOString();
        (c.data as PlanQuartierData).occurrences.push({ id: 'occ-c-1', modelId: 'pdq-78x100', status: AdhesiveStatus.OK, comment: 'relevé C', constatedAt: now, discoveredAt: now, previousConstats: [{ status: AdhesiveStatus.Absent, constatedAt: now }] });
        const others = JSON.stringify(mods.filter(m => m.line !== 'C'));
        const lieuId = legacy.find(l => l.modules.includes(c))!.id;
        await db.photos.add({ id: 'photo-1', lieuId, moduleId: BLAGNAC_PDQ_LEGACY_MODULE_ID, itemId: 'occ-c-1' } as any);
        await db.photos.add({ id: 'photo-autre', lieuId, moduleId: BLAGNAC_PDQ_LEGACY_MODULE_ID, itemId: 'autre-item' } as any);

        let result = await reconcilePlanQuartier(legacy);
        await relinkPhotosToModule(result.moduleRenames);
        for (let i = 0; i < 3; i++) result = await reconcilePlanQuartier(result.lieux);
        const after = blagnacPdq(result.lieux);
        const cAfter = after.find(m => m.line === 'C')!;
        expect(cAfter.id).toBe(BLAGNAC_PDQ_LINE_C_MODULE_ID);
        expect((cAfter.data as PlanQuartierData).occurrences.find(o => o.id === 'occ-c-1')).toMatchObject({ status: AdhesiveStatus.OK, comment: 'relevé C' });
        expect(JSON.stringify(after.filter(m => m.line !== 'C'))).toBe(others);
        expect((await db.photos.get('photo-1'))!.moduleId).toBe(BLAGNAC_PDQ_LINE_C_MODULE_ID);
        expect((await db.photos.get('photo-autre'))!.moduleId).toBe(BLAGNAC_PDQ_LEGACY_MODULE_ID);
        // Désormais un identifiant par module de la ligne C et du T1 (le conflit T1 / LAE reste à arbitrer).
        const ids = after.map(m => m.id);
        expect(ids.filter(id => id === BLAGNAC_PDQ_LINE_C_MODULE_ID)).toHaveLength(1);
    });
});

describe('Extension B (CLB) : stations futures', () => {
    it('base antérieure (CLB « en service ») : repasse en futur, données et identifiants conservés, idempotent', async () => {
        const lieux: Lieu[] = JSON.parse(JSON.stringify(await generateInitialLieuxDataAsync()));
        const ext = lieux.filter(l => ['Parc du Canal', 'Labège Madron'].includes(l.name)).flatMap(l => l.modules).filter(m => m.line === 'B');
        for (const m of ext) { m.isFuture = false; if (m.type === AuditModuleType.DAT) for (const s of (m.data as ModeData).stations) s.isFuture = false; }
        const idsBefore = ext.map(m => m.id);
        const dat = ext.find(m => m.type === AuditModuleType.DAT && (m.data as ModeData).stations[0].name === 'Parc du Canal')!;
        const dir = (dat.data as ModeData).stations[0].directions[0];
        const firstAdh = Object.keys(dir.dats[0].adhesives)[0];
        dir.dats[0].adhesives[firstAdh] = AdhesiveStatus.OK;

        expect(migrateLineBExtensionFuture(lieux)).toBe(true);
        expect(migrateLineBExtensionFuture(lieux)).toBe(false);
        expect(ext.every(m => m.isFuture)).toBe(true);
        expect(ext.map(m => m.id)).toEqual(idsBefore);
        expect(dir.dats[0].adhesives[firstAdh]).toBe(AdhesiveStatus.OK);
        // Les autres stations B ne bougent pas.
        const other = lieux.find(l => l.name === 'Ramonville')!.modules.filter(m => m.line === 'B');
        expect(other.every(m => !m.isFuture)).toBe(true);
    });
});
