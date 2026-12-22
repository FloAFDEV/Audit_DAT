// Exhaustivité de l'inventaire PDQ d'une station — notion DISTINCTE de la
// progression des contrôles. `inventoryConfirmedAt` n'est posé que par une
// action métier explicite ; `lastCheckedAt` reste une simple date d'activité.
import { PlanQuartierData, PlanQuartierInventoryReopening } from '../types';

type ReopenReason = PlanQuartierInventoryReopening['reason'];

export const isInventoryConfirmed = (d: PlanQuartierData): boolean => !!d.inventoryConfirmedAt;

/** Rouverte automatiquement (ajout/retrait/reset) et pas encore reconfirmée. */
export const inventoryNeedsReconfirmation = (d: PlanQuartierData): boolean => {
    if (d.inventoryConfirmedAt) return false;
    const last = d.inventoryHistory?.[d.inventoryHistory.length - 1];
    return !!last && last.reason !== 'manual';
};

export const confirmInventory = (d: PlanQuartierData, at: string, note?: string): void => {
    d.inventoryConfirmedAt = at;
    if (note?.trim()) d.inventoryNote = note.trim();
    d.lastCheckedAt = at; // activité uniquement
};

/** Lève la confirmation en la consignant ; no-op (false) si non confirmé. */
export const reopenInventory = (d: PlanQuartierData, at: string, reason: ReopenReason): boolean => {
    if (!d.inventoryConfirmedAt) return false;
    d.inventoryHistory = [...(d.inventoryHistory ?? []), {
        confirmedAt: d.inventoryConfirmedAt, reopenedAt: at, reason,
        ...(d.inventoryNote ? { note: d.inventoryNote } : {}),
    }];
    delete d.inventoryConfirmedAt;
    delete d.inventoryNote;
    return true;
};

const fmt = (iso: string) => {
    try { return new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }); } catch { return iso; }
};

/** Libellé court (CSV, listes) : état d'exhaustivité de l'inventaire de la station. */
export const inventoryLabel = (d: PlanQuartierData): string =>
    d.inventoryConfirmedAt ? `Confirmé exhaustif le ${fmt(d.inventoryConfirmedAt)}`
    : inventoryNeedsReconfirmation(d) ? 'Partiel (à reconfirmer)'
    : 'Partiel';

/** Texte d'état d'une station SANS exemplaire (jamais une absence physique sans confirmation). */
export const emptyStationStatusText = (d: PlanQuartierData): string =>
    d.inventoryConfirmedAt ? 'Aucun plan — inventaire confirmé exhaustif'
    : d.lastCheckedAt ? 'Contrôlée — inventaire non confirmé'
    : 'Non renseigné';
