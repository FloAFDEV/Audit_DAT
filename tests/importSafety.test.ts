// tests/importSafety.test.ts
// =================================================================
// B2 — un import défectueux ne doit JAMAIS modifier les données.
// Scénarios reproduits pendant les audits : [], {"data":[]}, {"name":"x"},
// modules:[null], module DAT data:null, modules:[{}] — chacun remplaçait,
// corrompait ou bloquait la base (écran « Chargement impossible »).
// Chaque cas vérifie : refus, base octet pour octet identique, état
// affiché identique, aucune sauvegarde consommée, redémarrage sain.
// =================================================================
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { db } from '../db';
import useAuditStore from '../store';
import { AuditModuleType, Lieu } from '../types';
import { backupDb, listBackups } from '../utils/backups';
import { buildFullExportPayload } from '../utils/signageSerializer';
import { validateImportedLieux } from '../utils/importValidation';

const S = () => useAuditStore.getState();
const reload = async () => {
    useAuditStore.setState({ lieux: [], isLoading: true, initError: null, selectedLieuId: null, selectedModuleId: null });
    await S().init();
};
const dbSnapshot = async () => JSON.stringify(await db.lieux.toArray());
const MARK = 'SAISIE-AGENT-B2';
const hasUserWork = async () => (await dbSnapshot()).includes(MARK);

/** Saisie agent : premier DAT passé en OK avec un commentaire repérable. */
const markUserWork = async () => {
    const lieux = await db.lieux.toArray();
    for (const l of lieux) {
        const m = l.modules.find(x => x.type === AuditModuleType.DAT);
        const dat = (m?.data as any)?.stations?.[0]?.directions?.[0]?.dats?.[0];
        if (!dat) continue;
        dat.adhesives[Object.keys(dat.adhesives)[0]!] = 'OK';
        dat.comment = MARK;
        await db.lieux.put(l);
        return;
    }
    throw new Error('aucun DAT dans le référentiel');
};

beforeEach(async () => {
    vi.restoreAllMocks();
    localStorage.clear();
    await backupDb.meta.clear();
    await backupDb.contents.clear();
    await db.lieux.clear();
    await db.events.clear();
    await reload();
    await markUserWork();
    await reload();
});

const lieuWith = (modules: unknown[]) => JSON.stringify([{ id: 'x', name: 'X', modules }]);

const INVALID: [string, string, RegExp][] = [
    ['[]', '[]', /aucune station/],
    ['{"data":[]}', '{"data":[]}', /aucune station/],
    ['{"name":"x"}', '{"name":"x"}', /liste des stations absente/],
    ['modules:[null]', lieuWith([null]), /module n°1 : élément vide/],
    ['module DAT data:null', lieuWith([{ id: 'm', type: 'DAT', name: 'DAT', line: 'A', data: null }]), /données d'audit absentes/],
    ['modules:[{}]', lieuWith([{}]), /module n°1 : identifiant manquant/],
    ['type inconnu', lieuWith([{ id: 'm', type: 'PIRATE', name: 'P', data: {} }]), /type d'audit inconnu/],
    ['DAT sans stations', lieuWith([{ id: 'm', type: 'DAT', name: 'DAT', data: { stations: null } }]), /stations absent/],
    ['DAT adhésifs null', lieuWith([{ id: 'm', type: 'DAT', name: 'DAT', data: { stations: [{ id: 's', name: 'S', directions: [{ id: 'd', name: 'D', dats: [{ id: 'k', adhesives: null }] }] }] } }]), /adhésifs absents/],
    ['PDQ photos non tableau', lieuWith([{ id: 'm', type: 'PLAN_QUARTIER', name: 'PDQ', data: { occurrences: [{ id: 'o', status: 'OK', photos: 'pas-un-tableau' }] } }]), /photos absent/],
    ['identifiants en double', JSON.stringify([{ id: 'x', name: 'X', modules: [] }, { id: 'x', name: 'Y', modules: [] }]), /en double/],
    ['JSON illisible', '{pas du json', /Format de fichier invalide/],
];

describe('B2 — imports invalides refusés sans aucune modification', () => {
    for (const [label, payload, message] of INVALID) {
        it(`refuse ${label}`, async () => {
            const before = await dbSnapshot();
            const stateBefore = JSON.stringify(S().lieux);
            const backupsBefore = (await listBackups()).length;

            await expect(S().handleImportJsonData(payload)).rejects.toThrow(message);

            expect(await dbSnapshot()).toBe(before);
            expect(JSON.stringify(S().lieux)).toBe(stateBefore);
            expect((await listBackups()).length).toBe(backupsBefore);
            await reload();
            expect(S().initError).toBeNull();
            expect(await hasUserWork()).toBe(true);
        }, 60000);
    }
});

describe('B2 — échec pendant l\'import : les données existantes sont préservées', () => {
    it('sauvegarde préalable impossible → import refusé, rien remplacé', async () => {
        const before = await dbSnapshot();
        const valid = JSON.stringify(await buildFullExportPayload()).replace(MARK, 'AUTRE');
        vi.spyOn(backupDb.contents, 'put').mockRejectedValue(new Error('QuotaExceededError'));
        await expect(S().handleImportJsonData(valid)).rejects.toThrow(/Import annulé/);
        expect(await dbSnapshot()).toBe(before);
    }, 60000);

    it('écriture interrompue en cours de transaction → annulée en bloc (lieux intacts)', async () => {
        const before = await dbSnapshot();
        const valid = JSON.stringify(await buildFullExportPayload()).replace(MARK, 'AUTRE');
        vi.spyOn(db.signageReferences, 'bulkPut').mockRejectedValue(new Error('disque plein'));
        await expect(S().handleImportJsonData(valid)).rejects.toThrow(/disque plein/);
        expect(await dbSnapshot()).toBe(before);
        await reload();
        expect(S().initError).toBeNull();
        expect(await hasUserWork()).toBe(true);
    }, 60000);

    it('import valide : appliqué, sauvegarde préalable créée, redémarrage sain', async () => {
        const valid = JSON.stringify(await buildFullExportPayload()).replace(MARK, 'IMPORT-VALIDE');
        await S().handleImportJsonData(valid);
        expect(await hasUserWork()).toBe(false);
        expect((await dbSnapshot()).includes('IMPORT-VALIDE')).toBe(true);
        const backups = await listBackups();
        expect(backups[0]?.scope).toBe('pre-import');
        await reload();
        expect(S().initError).toBeNull();
        expect(JSON.stringify(S().lieux).includes('IMPORT-VALIDE')).toBe(true);
    }, 60000);
});

// -----------------------------------------------------------------
// Robustesse : altérations systématiques d'un export réel. Pour chaque
// altération, soit l'import est refusé (base intacte), soit il est
// accepté et l'application redémarre sans erreur — jamais une base
// corrompue ni un démarrage bloqué.
// -----------------------------------------------------------------
describe('B2 — altérations d\'un export réel : jamais de base corrompue', () => {
    it('chaque conteneur remplacé par null / {} / "x" / 42', async () => {
        const full = await buildFullExportPayload();
        // Une station par type d'audit, pour un jeu réduit mais complet.
        const sample: Lieu[] = [];
        for (const type of Object.values(AuditModuleType)) {
            const lieu = full.data.find(l => l.modules.some(m => m.type === type) && !sample.includes(l));
            if (lieu) sample.push(lieu);
        }
        // Chemins altérés : le module et ses conteneurs jusqu'à 3 niveaux de profondeur.
        const paths: (string | number)[][] = [];
        sample.forEach((lieu, li) => lieu.modules.forEach((m, mi) => {
            if (mi > 0 && lieu.modules[mi - 1]!.type === m.type) return;
            const base = [li, 'modules', mi];
            paths.push(base, [...base, 'data']);
            const walk = (node: unknown, path: (string | number)[], depth: number) => {
                if (depth > 3 || !node || typeof node !== 'object') return;
                const entries = Array.isArray(node) ? node.slice(0, 1).map((v, i) => [i, v] as const) : Object.entries(node);
                for (const [k, v] of entries) {
                    if (v && typeof v === 'object') { paths.push([...path, k]); walk(v, [...path, k], depth + 1); }
                }
            };
            walk(m.data, [...base, 'data'], 0);
        }));
        expect(paths.length).toBeGreaterThan(40);

        const reference = JSON.stringify(sample);
        let refused = 0, accepted = 0;
        const failures: string[] = [];
        for (const path of paths) {
            for (const replacement of [null, {}, 'x', 42]) {
                const mutated = JSON.parse(reference);
                let node = mutated;
                for (const k of path.slice(0, -1)) node = node[k];
                node[path[path.length - 1]!] = replacement;
                // Validation seule (rapide) ; l'import complet est rejoué pour les cas acceptés.
                if (!validateImportedLieux(mutated).ok) { refused++; continue; }
                accepted++;
                const before = await dbSnapshot();
                try {
                    await S().handleImportJsonData(JSON.stringify(mutated));
                } catch {
                    if (await dbSnapshot() !== before) failures.push(`${path.join('.')}=${JSON.stringify(replacement)} : base modifiée malgré l'échec`);
                    continue;
                }
                await reload();
                if (S().initError) failures.push(`${path.join('.')}=${JSON.stringify(replacement)} : démarrage bloqué`);
            }
        }
        expect(failures).toEqual([]);
        expect(refused).toBeGreaterThan(0);
        // Des altérations tolérées (champ facultatif, valeur scalaire) passent bien par
        // l'import complet et le redémarrage : le test ne se contente pas de refuser.
        expect(accepted).toBeGreaterThan(10);
        console.info(`altérations : ${refused} refusées, ${accepted} acceptées et rejouées`);
        expect(refused + accepted).toBe(paths.length * 4);
    }, 600000);
});
