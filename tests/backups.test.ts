// tests/backups.test.ts
// =================================================================
// B3 — sauvegardes automatiques bornées et fiables (utils/backups.ts).
// Scénarios des audits : sauvegardes successives, dépassement du quota
// (la date avançait mais la sauvegarde restaurable restait GEN-10),
// correspondance date affichée ↔ contenu restauré, restauration répétée
// (le second clic restaurait l'état vierge), copies photo, échecs de
// stockage, reprise des anciennes sauvegardes localStorage.
// =================================================================
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { db } from '../db';
import useAuditStore from '../store';
import { AuditModuleType, FloorAdhesiveStatus, Lieu } from '../types';
import {
    backupDb, createBackupDb, latestBackup, listBackups, MAX_AUTO_BACKUPS, MAX_AUTO_BACKUP_CHARS,
    migrateLegacyLocalStorageBackups, pruneBackups, readBackupJson, writeBackup,
} from '../utils/backups';

const S = () => useAuditStore.getState();
const reload = async () => {
    useAuditStore.setState({ lieux: [], isLoading: true, initError: null, selectedLieuId: null, selectedModuleId: null });
    await S().init();
};
const gen = (g: number, extra: Partial<Lieu> = {}): Lieu => ({ id: `gen-${g}`, name: `GEN-${g}`, modules: [], ...extra });
const importGen = (g: number) => S().handleImportJsonData(JSON.stringify([gen(g)]));
const namesIn = (json: string | undefined) => (JSON.parse(json!).data as Lieu[]).map(l => l.name).sort().join(',');
const currentNames = async () => (await db.lieux.toArray()).map(l => l.name).sort().join(',');
const tick = () => new Promise(r => setTimeout(r, 3));

beforeEach(async () => {
    vi.restoreAllMocks();
    localStorage.clear();
    await backupDb.meta.clear();
    await backupDb.contents.clear();
    await db.lieux.clear();
    await db.lieux.put(gen(0));
    useAuditStore.setState({ lieux: [gen(0)] });
});

describe('B3 — sauvegardes successives et rotation bornée', () => {
    it('14 imports : au plus MAX_AUTO_BACKUPS sauvegardes, la plus récente = état avant le dernier import', async () => {
        for (let g = 1; g <= 14; g++) {
            const before = await currentNames();
            await importGen(g);
            await tick();
            const latest = (await latestBackup())!;
            // Date affichée = date d'une sauvegarde présente, dont le contenu
            // est exactement l'état d'avant l'import.
            expect(namesIn(await readBackupJson(latest.id))).toBe(before);
            expect(latest.scope).toBe('pre-import');
        }
        const all = await listBackups();
        expect(all).toHaveLength(MAX_AUTO_BACKUPS);
        // Les plus récentes sont conservées : GEN-4 … GEN-13.
        const kept = await Promise.all(all.map(async b => namesIn(await readBackupJson(b.id))));
        expect(kept).toEqual(Array.from({ length: 10 }, (_, i) => `GEN-${13 - i}`));
        // Aucune métadonnée orpheline, aucun contenu orphelin.
        expect(await backupDb.contents.count()).toBe(MAX_AUTO_BACKUPS);
    }, 60000);

    it('volume borné : les plus anciennes partent, jamais la plus récente ni une source protégée', async () => {
        const test = createBackupDb(`backups-volume-${Date.now()}`);
        const big = (i: number) => ({ id: `b${i}`, createdAt: new Date(2026, 0, i + 1).toISOString(), scope: 'pre-import', lieuxCount: 1, size: Math.floor(MAX_AUTO_BACKUP_CHARS / 3), contentHash: `h${i}`, origin: 'auto' as const });
        for (let i = 0; i < 5; i++) { await test.meta.put(big(i)); await test.contents.put({ id: `b${i}`, json: '{}' }); }
        const removed = await pruneBackups(['b0'], test);
        // Budget = 3 tiers : b4, b3 + b0 (protégée) ; b2 dépasserait le budget.
        expect(removed.sort()).toEqual(['b1', 'b2']);
        expect((await listBackups(test)).map(b => b.id)).toEqual(['b4', 'b3', 'b0']);
        await test.delete();
    });
});

describe('B3 — stockage plein ou en échec', () => {
    it('quota dépassé : import refusé, données intactes, la dernière sauvegarde affichée reste restaurable', async () => {
        await importGen(1); await tick();
        await importGen(2); await tick();
        const latestBefore = (await latestBackup())!;
        const spy = vi.spyOn(backupDb.contents, 'put').mockRejectedValue(Object.assign(new Error('quota'), { name: 'QuotaExceededError' }));
        await expect(importGen(3)).rejects.toThrow(/Import annulé/);
        spy.mockRestore();
        expect(await currentNames()).toBe('GEN-2');
        const latestAfter = (await latestBackup())!;
        // Ni date avancée, ni pointeur déplacé : même sauvegarde, même contenu.
        expect(latestAfter).toEqual(latestBefore);
        expect(namesIn(await readBackupJson(latestAfter.id))).toBe('GEN-1');
        expect(await backupDb.meta.count()).toBe(await backupDb.contents.count());
    }, 60000);

    it('relecture différente de l\'écriture : sauvegarde rejetée et retirée, import refusé', async () => {
        vi.spyOn(backupDb.contents, 'get').mockImplementation(((id: unknown) => Promise.resolve({ id: String(id), json: 'altéré' })) as never);
        await expect(importGen(1)).rejects.toThrow(/Import annulé/);
        vi.restoreAllMocks();
        expect(await listBackups()).toEqual([]);
        expect(await currentNames()).toBe('GEN-0');
    }, 60000);

    it('lecture de la sauvegarde impossible : restauration refusée, données intactes', async () => {
        await importGen(1); await tick();
        const source = (await latestBackup())!;
        vi.spyOn(backupDb.contents, 'get').mockRejectedValue(new Error('lecture impossible'));
        await expect(S().handleRestoreBackup(source.id)).rejects.toThrow(/lecture impossible/);
        vi.restoreAllMocks();
        expect(await currentNames()).toBe('GEN-1');
    }, 60000);

    it('sauvegarde supprimée entre-temps : message explicite, rien modifié', async () => {
        await expect(S().handleRestoreBackup('backup-inexistant')).rejects.toThrow(/introuvable/);
        expect(await currentNames()).toBe('GEN-0');
    });
});

describe('B3 — restauration par identifiant, idempotente', () => {
    it('restaurer deux fois la même sauvegarde redonne deux fois le même contenu ; sa source n\'est jamais déplacée', async () => {
        await importGen(1); await tick();
        // Source = sauvegarde de GEN-0 (avant l'import GEN-1).
        const gen0 = (await latestBackup())!;
        expect(namesIn(await readBackupJson(gen0.id))).toBe('GEN-0');

        await S().handleRestoreBackup(gen0.id);
        expect(await currentNames()).toBe('GEN-0');
        expect(S().lieux.map(l => l.name)).toEqual(['GEN-0']);
        const afterFirst = await listBackups();
        // Avant restauration : l'état GEN-1 est sauvegardé (pre-restore).
        expect(afterFirst[0]!.scope).toBe('pre-restore');
        expect(namesIn(await readBackupJson(afterFirst[0]!.id))).toBe('GEN-1');

        await S().handleRestoreBackup(gen0.id);
        expect(await currentNames()).toBe('GEN-0');
        expect(namesIn(await readBackupJson(gen0.id))).toBe('GEN-0');
        // Le second clic sauvegarde l'état courant puis restaure la MÊME source,
        // toujours présente et inchangée (auparavant : l'état vierge).
        expect((await listBackups()).length).toBe(afterFirst.length + 1);
        expect((await listBackups()).some(b => b.id === gen0.id)).toBe(true);
    }, 60000);

    it('la source d\'une restauration est protégée de la rotation, même la plus ancienne', async () => {
        for (let g = 1; g <= MAX_AUTO_BACKUPS; g++) { await importGen(g); await tick(); }
        const all = await listBackups();
        const oldest = all[all.length - 1]!;
        expect(all).toHaveLength(MAX_AUTO_BACKUPS);
        await S().handleRestoreBackup(oldest.id);
        expect((await listBackups()).some(b => b.id === oldest.id)).toBe(true);
        expect(await readBackupJson(oldest.id)).toBeTruthy();
        expect(await currentNames()).toBe(namesIn(await readBackupJson(oldest.id)));
    }, 60000);

    it('copies photo préservées par la sauvegarde et la restauration', async () => {
        const photo = 'data:image/jpeg;base64,' + 'Q'.repeat(300_000);
        const withPhoto: Lieu = gen(9, { modules: [{ id: 'pmr', type: AuditModuleType.PMR_FLOOR_ADHESIVE, name: 'PMR', data: { id: 'pmr', stationName: 'GEN-9', stationCode: 'G9', comment: '', adhesives: [{ id: 'a', name: 'A', status: FloorAdhesiveStatus.OK, photo_base64: photo, photo_id: 'ph-1' }] } }] } as Partial<Lieu>);
        await S().handleImportJsonData(JSON.stringify([withPhoto])); await tick();
        await importGen(10); await tick();
        const backupOfPhoto = (await latestBackup())!;
        await S().handleRestoreBackup(backupOfPhoto.id);
        const restored = (await db.lieux.get('gen-9'))!;
        const adhesive = (restored.modules[0]!.data as any).adhesives[0];
        expect(adhesive.photo_base64).toBe(photo);
        expect(adhesive.photo_id).toBe('ph-1');
    }, 60000);
});

describe('B3 — reprise des anciennes sauvegardes localStorage', () => {
    it('copiées à l\'identique, libérées de localStorage seulement après relecture ; illisibles conservées', async () => {
        const legacy = (n: number) => JSON.stringify({ exportDate: new Date(2026, 5, n).toISOString(), formatVersion: 2, data: [gen(100 + n)], signageReferences: [], scope: 'pre-import' });
        localStorage.setItem('tisseo-audit-backup-1780000000001', legacy(1));
        localStorage.setItem('tisseo-audit-backup-1780000000002', legacy(2));
        localStorage.setItem('tisseo-audit-backup-1780000000003', 'pas du json');
        localStorage.setItem('tisseo-audit-last-backup-key', 'tisseo-audit-backup-1780000000002');
        localStorage.setItem('tisseo-audit-theme', 'light');

        const result = await migrateLegacyLocalStorageBackups();
        expect(result).toEqual({ migrated: 2, kept: 1 });
        expect(await readBackupJson('legacy-1780000000001')).toBe(legacy(1));
        expect(await readBackupJson('legacy-1780000000002')).toBe(legacy(2));
        expect(localStorage.getItem('tisseo-audit-backup-1780000000001')).toBeNull();
        expect(localStorage.getItem('tisseo-audit-backup-1780000000003')).toBe('pas du json');
        // Une entrée non reprise : les anciens pointeurs restent, rien d'autre n'est touché.
        expect(localStorage.getItem('tisseo-audit-last-backup-key')).not.toBeNull();
        expect(localStorage.getItem('tisseo-audit-theme')).toBe('light');
        // Idempotente.
        expect(await migrateLegacyLocalStorageBackups()).toEqual({ migrated: 0, kept: 1 });
        // Restaurables comme les autres, jamais supprimées par la rotation.
        for (let g = 1; g <= MAX_AUTO_BACKUPS + 2; g++) await writeBackup({ exportDate: new Date(2027, 0, g).toISOString(), data: [gen(g)] }, 'pre-import');
        expect((await listBackups()).filter(b => b.origin === 'legacy')).toHaveLength(2);
        await S().handleRestoreBackup('legacy-1780000000002');
        expect(await currentNames()).toBe('GEN-102');
    }, 60000);

    it('au démarrage : reprise faite, journalisée une fois', async () => {
        localStorage.setItem('tisseo-audit-backup-1780000000009', JSON.stringify({ exportDate: '2026-06-09T00:00:00.000Z', data: [gen(9)], scope: 'reset-all' }));
        await reload();
        expect(S().initError).toBeNull();
        expect((await listBackups()).map(b => b.id)).toContain('legacy-1780000000009');
        expect(localStorage.getItem('tisseo-audit-backup-1780000000009')).toBeNull();
    }, 60000);
});

describe('B3 — base de sauvegardes indépendante de la base d\'audit', () => {
    it('survit à la suppression de la base d\'audit (réinitialisation forcée)', async () => {
        await importGen(1); await tick();
        const before = await listBackups();
        await db.delete();
        await db.open();
        expect(await listBackups()).toEqual(before);
        expect(await readBackupJson(before[0]!.id)).toBeTruthy();
    }, 60000);
});
