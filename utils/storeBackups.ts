// utils/storeBackups.ts
// =================================================================
// SAUVEGARDES ET ARCHIVES AVANT OPÉRATION DESTRUCTIVE (extrait de store.ts)
// -----------------------------------------------------------------
// Appelées par les actions du store depuis sa file d'écriture (opérations
// exclusives) : elles n'écrivent jamais dans `db.lieux`. Les copies vont
// dans la base distincte TisseoAuditBackups (utils/backups.ts) ; les
// archives consultables dans `db.history`.
// =================================================================

import { db } from '../db';
import { buildFullExportPayload } from './signageSerializer';
import { writeBackup } from './backups';
import { calculateComplianceScore, sanitizeDataForHistory } from './historyHelpers';

// ---------------------------------------------------------------
// BACKUP HELPERS
// ---------------------------------------------------------------

/** Déclenche le téléchargement d'un fichier JSON dans le navigateur. */
export const triggerJsonDownload = (data: object, filename: string) => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
};

/**
 * Sauvegarde automatique de toutes les données (base TisseoAuditBackups,
 * utils/backups.ts) avant toute opération destructive (reset, import,
 * restauration, mise à jour). Inclut le référentiel signalétique
 * (signageReferences) : les données ne doivent JAMAIS être perdues
 * silencieusement. Si l'écriture échoue et que `requireLocalCopy` n'est pas
 * demandé, déclenche un téléchargement de secours du fichier JSON.
 * @returns l'identifiant de la sauvegarde écrite et relue, ou '' sinon.
 */
export const backupBeforeReset = async (
    scope: string,
    options: { requireLocalCopy?: boolean; protectIds?: readonly string[] } = {},
): Promise<string> => {
    const fullPayload = await buildFullExportPayload();
    // Format identique à l'export JSON v2 (clé 'data' + signageReferences)
    // pour permettre la restauration complète, y compris via
    // "Restaurer une sauvegarde (.json)" après téléchargement.
    // Base de sauvegardes dédiée, écriture relue, rotation bornée
    // (utils/backups.ts) : la date affichée est toujours celle d'une
    // sauvegarde réellement présente — jamais avancée sans elle.
    const result = await writeBackup(fullPayload, scope, { protectIds: options.protectIds ?? [] });
    if (result.ok) return result.backup.id;
    console.error(`Sauvegarde automatique « ${scope} » non enregistrée :`, result.error);
    // requireLocalCopy : seule une copie écrite ET relue compte ; aucun
    // téléchargement de repli (il ne prouve rien).
    if (options.requireLocalCopy) return '';
    // Réinitialisations : téléchargement de secours, en complément
    // seulement (peu fiable en PWA iOS) — aucune date n'est mise à jour.
    try {
        triggerJsonDownload({ ...fullPayload, scope }, `backup-audit-${scope}-${Date.now()}.json`);
    } catch (error) {
        console.error('Téléchargement de secours impossible :', error);
    }
    return '';
};

// HISTORY HELPERS
/** Archive (instantané sans photos) prise avant une réinitialisation. */
export const saveHistoryEntry = async (title: string, type: 'GLOBAL' | 'CATEGORY' | 'MODULE_TYPE' | 'SINGLE_AUDIT', data: Parameters<typeof calculateComplianceScore>[0], categoryKey?: string) => {
    const score = calculateComplianceScore(data, type);
    const cleanData = sanitizeDataForHistory(data);
    
    await db.history.add({
        date: new Date().toISOString(),
        title,
        type,
        score,
        details: JSON.stringify(cleanData),
        categoryKey
    });
};
