// utils/backups.ts
// =================================================================
// SAUVEGARDES AUTOMATIQUES (avant import, réinitialisation, mise à jour…)
// -----------------------------------------------------------------
// Auparavant stockées dans localStorage (≈ 5 Mo pour tout le site) : sans
// limite de nombre, elles atteignaient le quota en quelques imports — la
// suivante échouait alors en silence, la date affichée avançait mais la
// sauvegarde restaurable restait une ancienne (B3).
//
// Désormais :
//   - base IndexedDB DISTINCTE de la base d'audit (`TisseoAuditBackups`) :
//     elle survit à la réinitialisation forcée (db.delete()) et reste
//     lisible quand la base d'audit ne se charge plus (écran d'erreur) ;
//   - métadonnées et contenu dans deux tables : la liste ne charge jamais
//     les contenus (plusieurs Mo chacun avec les copies photo) ;
//   - écriture puis relecture : une sauvegarde n'existe que si sa copie
//     relue est identique ;
//   - rotation bornée (nombre ET volume), jamais sur la sauvegarde la plus
//     récente ni sur une sauvegarde en cours de restauration ;
//   - chaque date affichée est celle d'une sauvegarde réellement présente.
// =================================================================

import Dexie, { type EntityTable } from 'dexie';

export interface BackupMeta {
    id: string;
    /** ISO — date de la sauvegarde (celle affichée à l'utilisateur). */
    createdAt: string;
    /** Motif : pre-import, pre-restore, reset-all, hard-reset, pre-update… */
    scope: string;
    lieuxCount: number;
    /** Taille du contenu JSON (caractères). */
    size: number;
    /** Empreinte du contenu d'audit (lieux + référentiel), hors date et motif. */
    contentHash: string;
    /** 'legacy' : ancienne sauvegarde localStorage reprise telle quelle. */
    origin: 'auto' | 'legacy';
}

interface BackupContent {
    id: string;
    json: string;
}

type BackupDb = Dexie & {
    meta: EntityTable<BackupMeta, 'id'>;
    contents: EntityTable<BackupContent, 'id'>;
};

export const createBackupDb = (name: string): BackupDb => {
    const instance = new Dexie(name) as BackupDb;
    instance.version(1).stores({
        meta: 'id, createdAt, scope',
        contents: 'id',
    });
    return instance;
};

export const backupDb = createBackupDb('TisseoAuditBackups');

/** Événement émis après chaque écriture ou rotation (rafraîchit la date affichée). */
export const BACKUPS_CHANGED_EVENT = 'auditref:backups-changed';
const notifyBackupsChanged = () => {
    try { if (typeof window !== 'undefined') window.dispatchEvent(new Event(BACKUPS_CHANGED_EVENT)); } catch { /* ignore */ }
};

/** Sauvegardes automatiques conservées (les plus récentes). */
export const MAX_AUTO_BACKUPS = 10;
/** Volume total conservé (caractères JSON, ≈ 2 octets chacun en IndexedDB). */
export const MAX_AUTO_BACKUP_CHARS = 120_000_000;

export type BackupResult = { ok: true; backup: BackupMeta; reused: boolean; error?: undefined } | { ok: false; error: string; backup?: undefined };

/** Empreinte rapide (cyrb53) : sert uniquement à reconnaître un contenu
 *  identique à la dernière sauvegarde, jamais à vérifier une écriture
 *  (vérifiée par relecture intégrale). */
export const hashContent = (text: string): string => {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
        const ch = text.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return `${text.length.toString(36)}-${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`;
};

interface BackupPayloadShape {
    exportDate: string;
    data: unknown[];
    signageReferences?: unknown[];
}

const contentHashOf = (payload: BackupPayloadShape) =>
    hashContent(JSON.stringify([payload.data, payload.signageReferences ?? null]));

const newId = () => `backup-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/** Sauvegardes de la plus récente à la plus ancienne (sans contenu). */
export const listBackups = async (db: BackupDb = backupDb): Promise<BackupMeta[]> =>
    (await db.meta.toArray()).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));

export const latestBackup = async (db: BackupDb = backupDb): Promise<BackupMeta | undefined> =>
    (await listBackups(db))[0];

/** Contenu JSON d'une sauvegarde ; undefined si elle n'existe plus. */
export const readBackupJson = async (id: string, db: BackupDb = backupDb): Promise<string | undefined> =>
    (await db.contents.get(id))?.json;

/**
 * Rotation : garde les MAX_AUTO_BACKUPS sauvegardes automatiques les plus
 * récentes dans la limite de volume. Jamais supprimées : la plus récente,
 * celles de `protectIds` (ex. la source d'une restauration en cours) et les
 * reprises de l'ancien stockage (volume borné par l'ancien quota).
 */
export const pruneBackups = async (protectIds: readonly string[] = [], db: BackupDb = backupDb): Promise<string[]> => {
    const all = await listBackups(db);
    const protectedIds = new Set(protectIds);
    const newestAuto = all.find(b => b.origin === 'auto');
    if (newestAuto) protectedIds.add(newestAuto.id);
    const auto = all.filter(b => b.origin === 'auto');
    // Les sauvegardes protégées occupent leur place d'abord ; les autres,
    // des plus récentes aux plus anciennes, dans ce qui reste du budget.
    const protectedAuto = auto.filter(b => protectedIds.has(b.id));
    let kept = protectedAuto.length;
    let volume = protectedAuto.reduce((sum, b) => sum + b.size, 0);
    const removed: string[] = [];
    for (const b of auto) {
        if (protectedIds.has(b.id)) continue;
        if (kept < MAX_AUTO_BACKUPS && volume + b.size <= MAX_AUTO_BACKUP_CHARS) {
            kept++;
            volume += b.size;
            continue;
        }
        removed.push(b.id);
    }
    if (removed.length) {
        await db.transaction('rw', [db.meta, db.contents], async () => {
            await db.meta.bulkDelete(removed);
            await db.contents.bulkDelete(removed);
        });
    }
    return removed;
};

/**
 * Écrit une sauvegarde puis la relit intégralement. Si le contenu d'audit
 * est identique à la sauvegarde la plus récente, celle-ci est réutilisée
 * (une restauration répétée ne fait pas tourner la rotation).
 */
export const writeBackup = async (
    payload: BackupPayloadShape,
    scope: string,
    options: { protectIds?: readonly string[] } = {},
    db: BackupDb = backupDb,
): Promise<BackupResult> => {
    try {
        const contentHash = contentHashOf(payload);
        const latest = await latestBackup(db);
        if (latest && latest.contentHash === contentHash && (await db.contents.get(latest.id))) {
            return { ok: true, backup: latest, reused: true };
        }
        const json = JSON.stringify({ ...payload, scope });
        const meta: BackupMeta = {
            id: newId(),
            createdAt: payload.exportDate,
            scope,
            lieuxCount: payload.data.length,
            size: json.length,
            contentHash,
            origin: 'auto',
        };
        await db.transaction('rw', [db.meta, db.contents], async () => {
            await db.contents.put({ id: meta.id, json });
            await db.meta.put(meta);
        });
        const reread = await db.contents.get(meta.id);
        if (reread?.json !== json) {
            await db.transaction('rw', [db.meta, db.contents], async () => {
                await db.meta.delete(meta.id);
                await db.contents.delete(meta.id);
            }).catch(() => undefined);
            return { ok: false, error: 'Sauvegarde illisible après écriture.' };
        }
        await pruneBackups(options.protectIds ?? [], db).catch(error => {
            console.warn('Rotation des sauvegardes reportée :', error);
        });
        notifyBackupsChanged();
        return { ok: true, backup: meta, reused: false };
    } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
};

// -----------------------------------------------------------------
// Reprise de l'ancien stockage (localStorage)
// -----------------------------------------------------------------
const LEGACY_PREFIX = 'tisseo-audit-backup-';
const LEGACY_POINTERS = ['tisseo-audit-last-backup-key', 'tisseo-audit-last-backup-date', 'tisseo-audit-pre-update-backup-key'];

/**
 * Reprend chaque ancienne sauvegarde localStorage dans la base de
 * sauvegardes, octet pour octet, et ne libère la clé localStorage
 * qu'après relecture identique. Une entrée illisible reste en place,
 * intacte. Idempotente (id dérivé de la clé). Les reprises ne sont jamais
 * concernées par la rotation : aucune n'est perdue.
 */
export const migrateLegacyLocalStorageBackups = async (db: BackupDb = backupDb): Promise<{ migrated: number; kept: number }> => {
    let migrated = 0;
    let kept = 0;
    let keys: string[] = [];
    try {
        keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '')
            .filter(k => k.startsWith(LEGACY_PREFIX));
    } catch {
        return { migrated, kept };
    }
    for (const key of keys) {
        try {
            const json = localStorage.getItem(key);
            if (!json) continue;
            const parsed = JSON.parse(json) as Partial<BackupPayloadShape> & { scope?: unknown };
            const data = Array.isArray(parsed) ? parsed : parsed.data;
            if (!Array.isArray(data)) { kept++; continue; }
            const stamp = Number(key.slice(LEGACY_PREFIX.length));
            const createdAt = typeof parsed.exportDate === 'string' ? parsed.exportDate
                : Number.isFinite(stamp) ? new Date(stamp).toISOString() : new Date(0).toISOString();
            const id = `legacy-${key.slice(LEGACY_PREFIX.length)}`;
            const meta: BackupMeta = {
                id, createdAt,
                scope: typeof parsed.scope === 'string' ? parsed.scope : 'ancien',
                lieuxCount: data.length,
                size: json.length,
                contentHash: hashContent(JSON.stringify([data, (parsed as BackupPayloadShape).signageReferences ?? null])),
                origin: 'legacy',
            };
            await db.transaction('rw', [db.meta, db.contents], async () => {
                await db.contents.put({ id, json });
                await db.meta.put(meta);
            });
            if ((await db.contents.get(id))?.json !== json) { kept++; continue; }
            localStorage.removeItem(key);
            migrated++;
        } catch (error) {
            console.warn(`Ancienne sauvegarde ${key} conservée en place :`, error);
            kept++;
        }
    }
    if (migrated > 0) notifyBackupsChanged();
    if (kept === 0) {
        for (const pointer of LEGACY_POINTERS) {
            try { localStorage.removeItem(pointer); } catch { /* ignore */ }
        }
    }
    return { migrated, kept };
};
