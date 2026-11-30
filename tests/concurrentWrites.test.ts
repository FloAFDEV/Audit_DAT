// tests/concurrentWrites.test.ts
// =================================================================
// B1 — écritures concurrentes dans le store (store.ts::_updateLieuById).
// Scénarios reproduits pendant les audits : chacun perdait une saisie
// (deux statuts sur un même DAT, statut + commentaire, photo volumineuse
// + statut, changement de station pendant une écriture). Toutes les
// modifications doivent survivre, et l'écran (store) doit toujours
// correspondre à la base (Dexie) une fois les écritures terminées.
// =================================================================
import { describe, it, expect, beforeEach, vi } from 'vitest';
import toast from 'react-hot-toast';
import { db } from '../db';
import useAuditStore from '../store';
import { AuditModuleType, AdhesiveStatus, FloorAdhesiveStatus, Lieu, TransportMode } from '../types';

const lieuOf = (id: string): Lieu => ({
    id, name: id,
    modules: [{
        id: `dat-${id}`, type: AuditModuleType.DAT, name: 'DAT', line: 'A',
        data: {
            id: `mode-${id}`, name: id, type: TransportMode.METRO, line: 'A',
            stations: [{ id: 'st', name: 'St', directions: [{ id: 'dir', name: 'Dir', dats: [{
                id: 'dat', name: 'DAT 01', comment: '',
                adhesives: { a1: AdhesiveStatus.NotChecked, a2: AdhesiveStatus.NotChecked, a3: AdhesiveStatus.NotChecked },
            }] }] }],
        },
    }, {
        id: `pmr-${id}`, type: AuditModuleType.PMR_FLOOR_ADHESIVE, name: 'PMR', line: 'A',
        data: { id: `pmr-${id}`, stationName: id, stationCode: id, comment: '', adhesives: [
            { id: 'p1', name: 'P1', status: FloorAdhesiveStatus.NotChecked },
            { id: 'p2', name: 'P2', status: FloorAdhesiveStatus.NotChecked },
        ] },
    }],
} as Lieu);

const S = () => useAuditStore.getState();
const select = (lieuId: string, moduleId: string) => useAuditStore.setState({
    selectedLieuId: lieuId, selectedModuleId: moduleId,
    selectedStationId: 'st', selectedDirectionId: 'dir', selectedDatId: 'dat',
});
const dat = (l: Lieu | undefined) => (l!.modules[0]!.data as any).stations[0].directions[0].dats[0];
const pmr = (l: Lieu | undefined) => (l!.modules[1]!.data as any);
const inState = (id: string) => S().lieux.find(l => l.id === id);
/** Écran = base : chaque station du store est identique à celle en base. */
const expectStoreMatchesDb = async () => {
    for (const l of S().lieux) expect(await db.lieux.get(l.id)).toEqual(l);
};

beforeEach(async () => {
    vi.restoreAllMocks();
    const X = lieuOf('X'), Y = lieuOf('Y');
    await db.lieux.clear();
    await db.lieux.bulkPut([X, Y]);
    useAuditStore.setState({ lieux: [X, Y] });
});

describe('B1 — modifications rapprochées, aucune perte', () => {
    it('deux statuts sur le même DAT, sans attendre le premier', async () => {
        select('X', 'dat-X');
        await Promise.all([S().handleDatStatusChange('a1', AdhesiveStatus.OK), S().handleDatStatusChange('a2', AdhesiveStatus.Absent)]);
        expect(dat(await db.lieux.get('X')).adhesives).toMatchObject({ a1: 'OK', a2: 'Absent' });
        await expectStoreMatchesDb();
    });

    it('statut et commentaire simultanés', async () => {
        select('X', 'dat-X');
        await Promise.all([S().handleDatStatusChange('a1', AdhesiveStatus.OK), S().handleDatCommentChange('fissure')]);
        const d = dat(await db.lieux.get('X'));
        expect(d.adhesives.a1).toBe('OK');
        expect(d.comment).toBe('fissure');
        await expectStoreMatchesDb();
    });

    it('saisie rapide d\'un commentaire : l\'écran suit chaque frappe, la base reçoit le texte final', async () => {
        select('X', 'dat-X');
        const text = 'Adhesif decolle cote quai';
        const writes: Promise<unknown>[] = [];
        for (let i = 1; i <= text.length; i++) {
            writes.push(S().handleDatCommentChange(text.slice(0, i)));
            // Mise à jour IMMÉDIATE de l'état : un champ contrôlé ne revient jamais en arrière.
            expect(dat(inState('X')).comment).toBe(text.slice(0, i));
        }
        await Promise.all(writes);
        expect(dat(await db.lieux.get('X')).comment).toBe(text);
        await expectStoreMatchesDb();
    });

    it('écriture photo volumineuse et modification de statut', async () => {
        select('X', 'pmr-X');
        const big = 'data:image/jpeg;base64,' + 'A'.repeat(2_000_000);
        await Promise.all([
            S().handlePmrFloorAdhesivePhotoChange('p1', big),
            S().handlePmrFloorAdhesiveStatusChange('p2', FloorAdhesiveStatus.OK),
        ]);
        const p = pmr(await db.lieux.get('X'));
        expect(p.adhesives[0].photo_base64).toBe(big);
        expect(p.adhesives[1].status).toBe(FloorAdhesiveStatus.OK);
        await expectStoreMatchesDb();
    });

    it('changement de station pendant une écriture : les deux stations gardent leur saisie, y compris après la saisie suivante', async () => {
        select('X', 'dat-X');
        const a = S().handleDatStatusChange('a1', AdhesiveStatus.OK);
        select('Y', 'dat-Y');
        const b = S().handleDatStatusChange('a1', AdhesiveStatus.OK);
        await Promise.all([a, b]);
        expect(dat(await db.lieux.get('X')).adhesives.a1).toBe('OK');
        expect(dat(await db.lieux.get('Y')).adhesives.a1).toBe('OK');
        expect(dat(inState('X')).adhesives.a1).toBe('OK');
        // Auparavant : l'état mémoire de X était périmé et la saisie suivante
        // réécrivait a1 = NotChecked en base.
        select('X', 'dat-X');
        await S().handleDatStatusChange('a2', AdhesiveStatus.OK);
        expect(dat(await db.lieux.get('X')).adhesives).toMatchObject({ a1: 'OK', a2: 'OK' });
        await expectStoreMatchesDb();
    });

    it('rafale mixte sur deux stations et deux modules : tout est conservé, dans l\'ordre', async () => {
        const ops: Promise<unknown>[] = [];
        select('X', 'dat-X'); ops.push(S().handleDatStatusChange('a1', AdhesiveStatus.OK));
        select('Y', 'pmr-Y'); ops.push(S().handlePmrFloorAdhesiveStatusChange('p1', FloorAdhesiveStatus.OK));
        select('X', 'dat-X'); ops.push(S().handleDatStatusChange('a2', AdhesiveStatus.OK), S().handleDatCommentChange('v1'), S().handleDatCommentChange('v2'));
        select('Y', 'dat-Y'); ops.push(S().handleDatStatusChange('a3', AdhesiveStatus.Absent));
        select('X', 'dat-X'); ops.push(S().handleDatStatusChange('a1', AdhesiveStatus.Absent));
        await Promise.all(ops);
        expect(dat(await db.lieux.get('X'))).toMatchObject({ comment: 'v2', adhesives: { a1: 'Absent', a2: 'OK' } });
        expect(dat(await db.lieux.get('Y')).adhesives.a3).toBe('Absent');
        expect(pmr(await db.lieux.get('Y')).adhesives[0].status).toBe(FloorAdhesiveStatus.OK);
        await expectStoreMatchesDb();
    });

    it('réinitialisation d\'une station pendant une saisie sur une autre : aucune des deux n\'est annulée', async () => {
        select('Y', 'dat-Y');
        await S().handleDatStatusChange('a1', AdhesiveStatus.OK);
        select('X', 'pmr-X');
        await S().handlePmrFloorAdhesiveStatusChange('p1', FloorAdhesiveStatus.OK);
        select('Y', 'dat-Y');
        const edit = S().handleDatStatusChange('a2', AdhesiveStatus.OK);
        select('X', 'pmr-X');
        const reset = S().handleResetPmrFloorAdhesive();
        await Promise.all([edit, reset]);
        expect(dat(await db.lieux.get('Y')).adhesives).toMatchObject({ a1: 'OK', a2: 'OK' });
        expect(pmr(await db.lieux.get('X')).adhesives[0].status).toBe(FloorAdhesiveStatus.NotChecked);
        await expectStoreMatchesDb();
    });
});

describe('B1 — échec d\'écriture au milieu d\'une rafale', () => {
    it('l\'écran revient au contenu enregistré ; les saisies suivantes repartent normalement', async () => {
        select('X', 'dat-X');
        await S().handleDatStatusChange('a3', AdhesiveStatus.OK);
        vi.spyOn(toast, 'error');
        vi.spyOn(db.lieux, 'put').mockRejectedValueOnce(new Error('QuotaExceededError'));
        const first = S().handleDatStatusChange('a1', AdhesiveStatus.OK);
        const second = S().handleDatStatusChange('a2', AdhesiveStatus.OK);
        await expect(first).rejects.toThrow('QuotaExceededError');
        // Saisie antérieure à l'échec : annulée elle aussi (jamais affichée sans être en base).
        await expect(second).rejects.toThrow(/non enregistrée/);
        expect(toast.error).toHaveBeenCalledTimes(1);
        expect(dat(inState('X')).adhesives).toMatchObject({ a1: 'NotChecked', a2: 'NotChecked', a3: 'OK' });
        await expectStoreMatchesDb();
        await S().handleDatStatusChange('a1', AdhesiveStatus.Absent);
        expect(dat(await db.lieux.get('X')).adhesives).toMatchObject({ a1: 'Absent', a3: 'OK' });
        await expectStoreMatchesDb();
    });
});
