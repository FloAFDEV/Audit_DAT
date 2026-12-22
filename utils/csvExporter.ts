
// utils/csvExporter.ts

import {
    Lieu, AuditModule, AuditModuleType, ModeData, Pr, EcaData, PMRFloorAdhesiveData, CognitivePictogramData,
    PlanQuartierData, AdhesiveStatus, FloorAdhesiveStatus, EquipmentType, EcaEquipmentType, MaintenanceItem, SignageReference,
} from '../types';
import { getCognitivePictogramDimension } from '../data/cognitive_pictograms';
import { getPmrMaterial } from '../data/pmr_materials';
import { physicalStationIndex } from './cockpit/exportStationOrder';
import { parseAdhesiveName } from './adhesiveNames';
import { buildExportCatalogue } from './effectiveAdhesives';
import { AUDIT_CATEGORIES, AUDIT_MODULES_CONFIG } from '../data/config';
import { buildFullExportPayload, validateLieuxData } from './signageSerializer';

/**
 * Converts a string into a URL-friendly slug.
 * @param text The string to convert.
 * @returns The slugified string.
 */
import { pdqSharedOwnerLine, pdqSharedStatusText } from './pdqSharedStations';
import { inventoryLabel, emptyStationStatusText } from './pdqInventory';

export const slugify = (text: string): string => {
    if (!text) return '';
    return text
        .toString()
        .toLowerCase()
        .normalize('NFD') // split an accented letter in the base letter and the accent
        .replace(/[\u0300-\u036f]/g, '') // remove all previously split accents
        .replace(/[()]/g, '') // remove parentheses
        .replace(/\s+/g, '-') // replace spaces with -
        .replace(/[^\w-]+/g, '') // remove all non-word chars
        .replace(/--+/g, '-') // replace multiple - with single -
        .replace(/^-+/, '') // trim - from start of text
        .replace(/-+$/, ''); // trim - from end of text
};


// Helper to create a download link for a file
export const downloadFile = (content: string, fileName: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(link.href);
};

// =================================================================
// SECTION: JSON EXPORT/IMPORT
// =================================================================

/**
 * Export JSON complet (format v2) : lieux + signageReferences.
 * Lit directement les tables Dexie — le référentiel est TOUJOURS inclus
 * dans la sauvegarde. Reste compatible en restauration avec les anciens
 * fichiers (format v1).
 */
export const exportLieuxToJson = async (): Promise<{ success: boolean }> => {
    try {
        const payload = await buildFullExportPayload();
        const jsonString = JSON.stringify(payload, null, 2);
        downloadFile(jsonString, `export-auditref-${new Date().toISOString().slice(0, 10)}.json`, 'application/json');
        return { success: true };
    } catch (error) {
        console.error("Failed to export to JSON:", error);
        return { success: false };
    }
};

// Validation des lieux : déplacée dans utils/signageSerializer.ts (source unique),
// ré-exportée ici pour ne pas casser les imports existants.
export const validateImportedData = validateLieuxData;

// =================================================================
// SECTION: CALENDAR (.ics) EXPORT & HOLIDAY LOGIC
// =================================================================

/**
 * Calcule le jour de Pâques pour une année donnée (Algorithme de Meeus/Jones/Butcher).
 */
const getEasterDate = (year: number): Date => {
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31);
    const day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(year, month - 1, day);
};

/**
 * Vérifie si une date est un jour férié en France.
 */
const isHoliday = (date: Date): boolean => {
    const d = date.getDate();
    const m = date.getMonth() + 1; // Janvier = 1
    const year = date.getFullYear();

    // Jours fériés fixes
    if (
        (d === 1 && m === 1) ||   // Jour de l'An
        (d === 1 && m === 5) ||   // Fête du Travail
        (d === 8 && m === 5) ||   // Victoire 1945
        (d === 14 && m === 7) ||  // Fête Nationale
        (d === 15 && m === 8) ||  // Assomption
        (d === 1 && m === 11) ||  // Toussaint
        (d === 11 && m === 11) || // Armistice 1918
        (d === 25 && m === 12)    // Noël
    ) {
        return true;
    }

    // Jours fériés mobiles (basés sur Pâques)
    const easter = getEasterDate(year);
    
    // Lundi de Pâques (+1 jour)
    const easterMonday = new Date(easter);
    easterMonday.setDate(easter.getDate() + 1);
    if (date.getTime() === easterMonday.getTime()) return true;

    // Ascension (+39 jours)
    const ascension = new Date(easter);
    ascension.setDate(easter.getDate() + 39);
    if (date.getTime() === ascension.getTime()) return true;

    // Lundi de Pentecôte (+50 jours)
    const pentecostMonday = new Date(easter);
    pentecostMonday.setDate(easter.getDate() + 50);
    if (date.getTime() === pentecostMonday.getTime()) return true;

    return false;
};

/**
 * Vérifie si une date est un jour ouvré (ni week-end, ni férié).
 */
const isBusinessDay = (date: Date): boolean => {
    const day = date.getDay();
    // 0 = Dimanche, 6 = Samedi
    if (day === 0 || day === 6) return false;
    // Normaliser l'heure pour la comparaison de jours fériés
    const normalizedDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    if (isHoliday(normalizedDate)) return false;
    return true;
};

/**
 * Calcule la date de rappel initiale en ajoutant des mois.
 * Si la date tombe un week-end ou un jour férié, elle est décalée au prochain jour ouvré.
 * @param monthsToAdd Le nombre de mois à ajouter à la date actuelle.
 * @returns Un objet Date représentant la date de rappel suggérée.
 */
export const calculateInitialReminderDate = (monthsToAdd: number): Date => {
    let date = new Date();
    // Reset hours to avoid timezone shifts affecting the date calculation roughly
    date.setHours(12, 0, 0, 0);
    date.setMonth(date.getMonth() + monthsToAdd);

    // Boucle jusqu'à trouver un jour ouvré
    while (!isBusinessDay(date)) {
        date.setDate(date.getDate() + 1);
    }

    return date;
};

interface IcsOptions {
    title: string;
    description: string;
    reminderDate: Date;
}

const escapeIcsText = (text: string): string => {
    return text.replace(/,/g, '\\,').replace(/;/g, '\\;').replace(/\n/g, '\\n');
};

export const generateAndDownloadIcsFile = (options: IcsOptions) => {
    const { title, description, reminderDate } = options;
    
    const formatDate = (date: Date) => {
        return date.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    };

    const dateString = reminderDate.toISOString().substring(0, 10).replace(/-/g, '');
    
    const icsContent = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//AuditRef//NONSGML v1.0//EN',
        'BEGIN:VEVENT',
        `UID:${new Date().getTime()}@auditref.app`,
        `DTSTAMP:${formatDate(new Date())}`,
        `DTSTART;VALUE=DATE:${dateString}`,
        `SUMMARY:${escapeIcsText(title)}`,
        `DESCRIPTION:${escapeIcsText(description)}`,
        'END:VEVENT',
        'END:VCALENDAR'
    ].join('\r\n');

    downloadFile(icsContent, 'rappel_suivi_audits.ics', 'text/calendar');
};


// =================================================================
// SECTION: CSV EXPORT
// =================================================================

// Helper to escape CSV values
export const escapeCsv = (value: any): string => {
    if (value === null || value === undefined) {
        return '';
    }
    let str = String(value);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        str = `"${str.replace(/"/g, '""')}"`;
    }
    return str;
};

const statusTranslations: { [key: string]: string } = {
    // AdhesiveStatus values
    'NotChecked': 'Non contrôlé',
    'Absent': 'Absent',
    'ToBeReplaced': 'À remplacer',
    'NotApplicable': 'Non applicable',
    // FloorAdhesiveStatus values
    'ToPlan': 'À planifier',
    // EquipmentStatusType values
    'OK': 'OK',
    'DEGRADED': 'Dégradé',
    'HS': 'HS',
    'ABSENT': 'Absent',
    'TO_REPLACE': 'À remplacer',
    'NOT_APPLICABLE': 'Non applicable',
};

/** Description courte des 4 modèles figés (data/signage_seed.ts) — mêmes
 *  dimensions/support que le référentiel, jamais recalculées ici. */
const PDQ_MODEL_DESCRIPTIONS: Record<string, string> = {
    'pdq-78x100': 'Plan de quartier (sans header ni footer) | 78x100cm | Plastifié',
    'pdq-78x120': 'Plan de quartier (avec header et footer) | 78x120cm | Plastifié',
    'pdq-78x120-dibond': 'Plan de quartier (avec header et footer) | 78x120cm | Dibond, sur grillage',
    'pdq-adhesif': 'Plan de quartier (adhésif) | 78x120cm | Adhésif',
    'pdq-vitrophanie': 'Plan de quartier 78×120 (vitrophanie + plastification) | 78x120cm | Vitrophanie recto verso, plastifiée',
    'pem3d-120x80': 'PEM 3D | 120x80cm | Dibond',
};


const getModeFromLine = (line: string | undefined): string => {
    if (!line) return '';
    if (['A', 'B', 'C'].includes(line)) return 'METRO';
    if (line === 'TRAM') return 'TRAM';
    if (line === 'TELEO') return 'TELEO';
    return '';
};

const formatCompletionDate = (isoDate?: string): string => {
    if (!isoDate) return '';
    // Force date format only (no time)
    return new Date(isoDate).toLocaleDateString('fr-FR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
    });
};

interface CsvRow {
    'Date de l\'export': string;
    'Date de Réalisation': string;
    Lieu: string;
    'Type d\'Audit': string;
    Ligne: string;
    Mode: string;
    'Direction/Équipement/Accès': string;
    'Élément': string;
    'Statut': string;
    'Repère': string;
    'Description Adhésif': string;
    'Localisation Adhésif': string;
    'Photo Jointe': string;
    'Note Photo': string;
    'Commentaire': string;
    /** Exhaustivité de l'inventaire PDQ de la station (colonne finale). */
    'Inventaire station': string;
}

// =================================================================
// SECTION: TRANSFORMATION / GROUPEMENT DES LIGNES CSV
// =================================================================

/**
 * Groupe une liste de CsvRow par station puis par direction.
 *
 * Structure retournée :
 *   stationKey (= "Ligne||Lieu") → directionKey → CsvRow[]
 *
 * Les stations et directions conservent l'ordre dans lequel elles
 * apparaissent dans `rows` (le tri amont doit donc être appliqué avant).
 * Compatible Excel : chaque ligne de données garde Lieu + Direction répétés,
 * ce qui permet de filtrer librement dans n'importe quelle colonne.
 *
 * @example
 *   const sorted  = [...rows].sort(comparator);
 *   const grouped = groupRowsByStationAndDirection(sorted);
 *   for (const [stationKey, dirMap] of grouped) {
 *       for (const [dir, items] of dirMap) { ... }
 *   }
 */
export function groupRowsByStationAndDirection(
    rows: CsvRow[],
): Map<string, Map<string, CsvRow[]>> {
    const grouped = new Map<string, Map<string, CsvRow[]>>();

    for (const row of rows) {
        // Clé de station : inclut la ligne pour traiter les homonymes inter-lignes
        const stationKey   = `${row.Ligne}||${row.Lieu}`;
        const directionKey = row['Direction/Équipement/Accès'] || '(Sans direction)';

        if (!grouped.has(stationKey)) {
            grouped.set(stationKey, new Map());
        }
        const stationGroup = grouped.get(stationKey)!;

        if (!stationGroup.has(directionKey)) {
            stationGroup.set(directionKey, []);
        }
        stationGroup.get(directionKey)!.push(row);
    }

    return grouped;
}

/**
 * Aplatit la structure groupée (station → direction → items) en un tableau
 * de lignes CSV ordonné, avec insertion de lignes de séparation visuelles.
 *
 * Résultat pour chaque station :
 *   [données direction 1 – toutes les lignes]
 *   [ligne séparatrice entre directions, Lieu répété pour filtre Excel]
 *   [données direction 2 – toutes les lignes]
 *   ...
 *   [ligne vide entre stations]
 *
 * Les lignes séparatrices ont :
 *   • `Lieu`                     = nom de la station  (filtre Excel cohérent)
 *   • `Ligne`                    = ligne de la station (filtre Excel cohérent)
 *   • `Type d'Audit`             = "– – –"            (repère visuel neutre)
 *   • `Direction/Équipement/Accès` = "── <direction> ──" (lisibilité directe)
 *   • tous les autres champs     = vide
 */
function buildGroupedCsvRows(
    sortedRows: CsvRow[],
    headerKeys: (keyof CsvRow)[],
): Partial<CsvRow>[] {
    const grouped = groupRowsByStationAndDirection(sortedRows);
    const result: Partial<CsvRow>[] = [];

    const blankRow = headerKeys.reduce(
        (acc, key) => ({ ...acc, [key]: '' }),
        {} as Partial<CsvRow>,
    );

    let firstStation = true;

    for (const [, directionMap] of grouped) {
        // Ligne vide entre chaque station
        if (!firstStation) {
            result.push({ ...blankRow });
        }
        firstStation = false;

        let firstDirection = true;

        for (const [directionKey, dirRows] of directionMap) {
            // Ligne séparatrice entre deux directions d'une même station
            if (!firstDirection) {
                const ref = dirRows[0];
                result.push({
                    ...blankRow,
                    'Lieu':                      ref?.Lieu ?? '',
                    'Ligne':                     ref?.Ligne ?? '',
                    'Type d\'Audit':             '– – –',
                    'Direction/Équipement/Accès': `── ${directionKey} ──`,
                });
            }
            firstDirection = false;

            for (const row of dirRows) {
                result.push(row);
            }
        }
    }

    return result;
}

// Tri physique des stations : rang commun (utils/cockpit/exportStationOrder),
// appliqué aux seules lignes historiquement ordonnées dans cet export — les
// autres lignes restent triées par ordre alphabétique, comme avant.
const CSV_PHYSICAL_ORDER_LINES: ReadonlySet<string> = new Set(['A', 'B', 'C', 'TRAM', 'TELEO']);

/** Libellé explicite d'une référence introuvable dans le catalogue
 *  IndexedDB comme dans le catalogue historique (donnée incohérente) :
 *  jamais une ligne silencieusement vide. */
export const missingReferenceLabel = (id: string): string => `Référence introuvable dans le catalogue (${id})`;

/**
 * Contenu du CSV global (export complet des audits). Les libellés des
 * adhésifs DAT, P+R et ECA viennent du catalogue IndexedDB
 * (signageReferences, via buildExportCatalogue) ; colonnes, identifiants,
 * quantités et ordre inchangés.
 */
export const buildLieuxCsvContent = (lieux: Lieu[], references: SignageReference[]): string | null => {
        const catalogue = buildExportCatalogue(references);
        const rows: CsvRow[] = [];
        const exportDate = new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
        
        for (const lieu of lieux) {
            for (const module of lieu.modules) {
                const line = module.line || '';
                const mode = getModeFromLine(line);

                const baseRow: CsvRow = {
                    'Date de l\'export': exportDate,
                    'Date de Réalisation': '',
                    Lieu: lieu.name,
                    'Type d\'Audit': module.name,
                    Ligne: line,
                    Mode: mode,
                    'Direction/Équipement/Accès': '',
                    'Élément': '',
                    'Statut': '',
                    'Repère': '',
                    'Description Adhésif': '',
                    'Localisation Adhésif': '',
                    'Photo Jointe': '',
                    'Note Photo': '',
                    'Commentaire': '',
                    'Inventaire station': module.type === AuditModuleType.PLAN_QUARTIER && !module.isFuture
                        ? (pdqSharedOwnerLine(module.line, (module.data as PlanQuartierData).stationName) ? `Recensé sur la ligne ${pdqSharedOwnerLine(module.line, (module.data as PlanQuartierData).stationName)}` : inventoryLabel(module.data as PlanQuartierData))
                        : '',
                };

                if (module.isFuture) {
                    rows.push({
                        ...baseRow,
                        'Élément': module.name,
                        'Statut': 'N/A (futur)',
                    });
                    continue;
                }

                switch (module.type) {
                    case AuditModuleType.DAT: {
                        const data = module.data as ModeData;
                        for (const station of data.stations) {
                            for (const direction of station.directions) {
                                for (const dat of direction.dats) {
                                    for (const [adhesiveId, status] of Object.entries(dat.adhesives)) {
                                        const adhesive = catalogue.datAdhesive(adhesiveId);
                                        const { repere, name: parsedAdhesiveName } = parseAdhesiveName(adhesive?.name);
                                        
                                        let description = '';
                                        let location = '';
                                        if (adhesive?.description) {
                                            const parts = adhesive.description.split('|');
                                            description = (parts[0] || '').replace('Dimensions:', '').trim();
                                            location = (parts[1] || '').replace('Localisation:', '').trim();
                                        }

                                        rows.push({
                                            ...baseRow,
                                            'Date de Réalisation': formatCompletionDate(dat.completionDate),
                                            'Direction/Équipement/Accès': direction.name,
                                            'Élément': dat.name,
                                            'Statut': statusTranslations[status as string] || status,
                                            'Repère': repere,
                                            'Description Adhésif': adhesive ? `${parsedAdhesiveName} | ${description}` : missingReferenceLabel(adhesiveId),
                                            'Localisation Adhésif': location,
                                            'Commentaire': dat.comment,
                                        });
                                    }
                                }
                            }
                        }
                        break;
                    }
                    case AuditModuleType.PR: {
                        const data = module.data as Pr;
                        for (const zone of data.zones) {
                            for (const equipment of zone.equipments) {
                                for (const [adhesiveId, status] of Object.entries(equipment.adhesives)) {
                                    const adhesive = catalogue.prAdhesive(equipment.type, adhesiveId);
                                    const { repere, name: parsedAdhesiveName } = parseAdhesiveName(adhesive?.name);
                                    
                                    let description = adhesive?.description || '';
                                    let dimensions = '';
                                    if (description.includes('//')) {
                                        const parts = description.split('//');
                                        description = parts[0].trim();
                                        dimensions = parts[1].trim();
                                    }

                                    let finalDescription = description;
                                    if (!description.toLowerCase().includes(parsedAdhesiveName.toLowerCase()) && parsedAdhesiveName) {
                                        finalDescription = `${parsedAdhesiveName} | ${description}`;
                                    }
                                    if (dimensions) {
                                        finalDescription += ` | ${dimensions}`;
                                    }
                                    if (!adhesive) finalDescription = missingReferenceLabel(adhesiveId);

                                    rows.push({
                                        ...baseRow,
                                        'Date de Réalisation': formatCompletionDate(equipment.completionDate),
                                        'Direction/Équipement/Accès': zone.name,
                                        'Élément': `${equipment.name} (${equipment.type})`,
                                        'Statut': statusTranslations[status as string] || status,
                                        'Repère': repere,
                                        'Description Adhésif': finalDescription,
                                        'Localisation Adhésif': adhesive?.location || '',
                                        'Commentaire': equipment.comment,
                                    });
                                }
                            }
                        }
                        break;
                    }
                    case AuditModuleType.ECA: {
                        const data = module.data as EcaData;
                        for (const eca of data.ecas) {
                            if (eca.isNotApplicable) {
                                rows.push({
                                    ...baseRow,
                                    'Date de Réalisation': formatCompletionDate(eca.completionDate),
                                    'Direction/Équipement/Accès': eca.accessPoint,
                                    'Élément': eca.name,
                                    'Statut': 'Non applicable',
                                    'Commentaire': eca.comment,
                                });
                                continue;
                            }
                            // Recherche par statusKey (id, ou id@ZH/id@ZB pour eca-1
                            // sur un ECA d'entrée), avec repli sur legacyStatusKey pour
                            // relire un audit réalisé avant l'introduction des zones
                            // (bare 'eca-1' sur un ECA d'entrée standard — jamais pour
                            // un type PMR, ambigu : cf. getEcaAdhesiveOccurrences).
                            // Une clé qui ne correspond plus à rien est ignorée, comme
                            // dans maintenanceGenerator.ts.
                            const occurrences = catalogue.ecaOccurrences(eca.type);
                            for (const [statusKey, status] of Object.entries(eca.adhesives)) {
                                const occurrence = occurrences.find(
                                    occ => occ.statusKey === statusKey || occ.legacyStatusKey === statusKey
                                );
                                if (!occurrence) continue;
                                const { repere, name: parsedAdhesiveName } = parseAdhesiveName(occurrence.name);

                                let description = '';
                                let location = '';
                                if (occurrence?.description) {
                                    const parts = occurrence.description.split('|');
                                    description = parts[0].trim();
                                    location = parts.slice(1).join('|').trim();
                                }

                                rows.push({
                                    ...baseRow,
                                    'Date de Réalisation': formatCompletionDate(eca.completionDate),
                                    'Direction/Équipement/Accès': eca.accessPoint,
                                    'Élément': eca.name,
                                    'Statut': statusTranslations[status as string] || status,
                                    'Repère': repere,
                                    'Description Adhésif': occurrence?.zoneLabel
                                        ? `${parsedAdhesiveName} (${occurrence.zoneLabel}) | ${description}`
                                        : `${parsedAdhesiveName} | ${description}`,
                                    'Localisation Adhésif': location,
                                    'Commentaire': eca.comment,
                                });
                            }
                        }
                        break;
                    }
                    case AuditModuleType.PMR_FLOOR_ADHESIVE: {
                        const data = module.data as PMRFloorAdhesiveData;
                        if (data.isNotApplicable) {
                            rows.push({
                                ...baseRow,
                                'Date de Réalisation': formatCompletionDate(data.completionDate),
                                'Élément': module.name,
                                'Statut': 'Non applicable',
                                'Commentaire': data.notApplicableReason || data.comment,
                            });
                            break;
                        }
                        const material = getPmrMaterial(data.stationName, module.name);
                        for (const adhesive of data.adhesives) {
                            let description = 'Adhésif de signalisation PMR au sol | 920x370mm';
                            if (material) {
                                description += ` | ${material}`;
                            }
                            rows.push({
                                ...baseRow,
                                'Date de Réalisation': formatCompletionDate(data.completionDate),
                                'Élément': '',
                                'Statut': statusTranslations[adhesive.status] || adhesive.status,
                                'Description Adhésif': description,
                                'Localisation Adhésif': '',
                                'Photo Jointe': adhesive.photo_base64 ? 'Oui (disponible via export/import JSON)' : 'Non',
                                'Note Photo': adhesive.photo_note || '',
                                'Commentaire': data.comment,
                            });
                        }
                        break;
                    }
                    case AuditModuleType.COGNITIVE_PICTOGRAMS: {
                        const data = module.data as CognitivePictogramData;
                        for (const pictogram of data.pictograms) {
                            const dimensions = getCognitivePictogramDimension(data.stationCode, pictogram.accessPointName);
                            rows.push({
                                ...baseRow,
                                'Date de Réalisation': formatCompletionDate(data.completionDate),
                                'Direction/Équipement/Accès': pictogram.accessPointName,
                                'Élément': 'Pictogramme cognitif (ou totem)',
                                'Statut': statusTranslations[pictogram.status] || pictogram.status,
                                'Description Adhésif': `Pictogramme pour orientation | ${dimensions}`,
                                'Localisation Adhésif': '',
                                'Commentaire': data.comment,
                            });
                        }
                        break;
                    }
                    case AuditModuleType.PLAN_QUARTIER: {
                        const data = module.data as PlanQuartierData;
                        // Station sans exemplaire : une ligne de statut (jamais un équipement) —
                        // « non renseigné » (à relever) ≠ « contrôlée, aucun plan » (absence confirmée).
                        if ((data.occurrences ?? []).length === 0) {
                            rows.push({
                                ...baseRow,
                                'Élément': module.name,
                                'Statut': pdqSharedOwnerLine(module.line, data.stationName) ? pdqSharedStatusText(pdqSharedOwnerLine(module.line, data.stationName)!) : emptyStationStatusText(data),
                            });
                        }
                        for (const occ of data.occurrences || []) {
                            // Cataloguée (modelId) → description figée du modèle ;
                            // découverte non cataloguée (adHocLabel) → décrite telle
                            // quelle, jamais rattachée à un modèle qu'elle n'est pas.
                            const description = occ.modelId
                                ? (PDQ_MODEL_DESCRIPTIONS[occ.modelId] ?? occ.modelId)
                                : `Découverte non cataloguée : ${occ.adHocLabel ?? '?'}${occ.adHocSupport ? ` | ${occ.adHocSupport}` : ''}`;
                            rows.push({
                                ...baseRow,
                                'Élément': occ.modelId ? '' : 'Plan de quartier (non catalogué)',
                                'Statut': statusTranslations[occ.status] || occ.status,
                                'Description Adhésif': description,
                                'Localisation Adhésif': occ.location || '',
                                'Commentaire': occ.comment || '',
                            });
                        }
                        break;
                    }
                    case AuditModuleType.SIGNALETIQUE: {
                        const data = module.data as ModeData;
                        const MULTI_QUAI_STATIONS_CSV = ['Arènes', 'Odyssud'];
                        const BIV_ADHESIVES = [
                            { field: 'ligneCaisson', label: 'BIV - Ligne caisson', dimensions: '6,7 × 2 cm' },
                            { field: 'destinationCaisson', label: 'BIV - Destination caisson', dimensions: '15,2 × 2 cm' },
                            { field: 'attenteMinCaisson', label: 'BIV - Attente en min caisson', dimensions: '18,2 × 2 cm' },
                            { field: 'dureeApproxCaisson', label: 'BIV - Durée approximative caisson', dimensions: '22,4 × 1,5 cm' },
                            { field: 'quaiCaisson', label: 'BIV - Quai caisson (multi-quais)', dimensions: '6 × 2 cm', multiQuaiOnly: true },
                        ];

                        for (const station of data.stations) {
                            if (!station.signaletique) continue;
                            const sig = station.signaletique;
                            const completionDate = formatCompletionDate(station.signaletiqueCompletionDate);

                            // Totem — objets uniques par extrémité (direction1 / direction2)
                            (['direction1', 'direction2'] as const).forEach(dir => {
                                const item = sig.totem?.[dir];
                                if (!item) return;
                                rows.push({
                                    ...baseRow,
                                    'Date de Réalisation': completionDate,
                                    'Direction/Équipement/Accès': dir,
                                    'Élément': 'Totem',
                                    'Statut': statusTranslations[item.status] || item.status,
                                    'Description Adhésif': (item as any).dimensions || '',
                                    'Commentaire': item.comment || '',
                                    'Note Photo': item.photo_note || '',
                                    'Photo Jointe': item.photo_base64 ? 'Oui' : 'Non'
                                });
                            });

                            // BIV, Plan Réseau, Plan Quartier, HAP — tableaux par direction meett/pdj
                            const ARRAY_CAT_LABELS: Record<string, string> = {
                                biv: 'BIV',
                                planReseau: 'Plan Réseau',
                                planQuartier: 'Plan Quartier',
                                hap: 'HAP (Fiche Horaire)'
                            };
                            (['biv', 'planReseau', 'planQuartier', 'hap'] as const).forEach(cat => {
                                (['meett', 'pdj'] as const).forEach(dir => {
                                    const items = sig[cat]?.[dir] ?? [];
                                    items.forEach((item, index) => {
                                        const itemName = `${ARRAY_CAT_LABELS[cat]} ${items.length > 1 ? `#${index + 1}` : ''}`.trim();
                                        rows.push({
                                            ...baseRow,
                                            'Date de Réalisation': completionDate,
                                            'Direction/Équipement/Accès': dir.toUpperCase(),
                                            'Élément': itemName,
                                            'Statut': statusTranslations[item.status] || item.status,
                                            'Description Adhésif': (item as any).dimensions || '',
                                            'Commentaire': item.comment || '',
                                            'Note Photo': item.photo_note || '',
                                            'Photo Jointe': item.photo_base64 ? 'Oui' : 'Non'
                                        });
                                        if (cat === 'biv') {
                                            BIV_ADHESIVES.forEach(adhesive => {
                                                if (adhesive.multiQuaiOnly && !MULTI_QUAI_STATIONS_CSV.includes(station.name || '')) return;
                                                const status = (item as any)[adhesive.field] ?? 'NotChecked';
                                                rows.push({
                                                    ...baseRow,
                                                    'Date de Réalisation': completionDate,
                                                    'Direction/Équipement/Accès': dir.toUpperCase(),
                                                    'Élément': items.length > 1 ? `${adhesive.label} #${index + 1}` : adhesive.label,
                                                    'Statut': statusTranslations[status] || status,
                                                    'Description Adhésif': adhesive.dimensions,
                                                    'Commentaire': '',
                                                });
                                            });
                                        }
                                    });
                                });
                            });

                            // Bandeau Station — objets uniques par extrémité avec sous-champs
                            (['direction1', 'direction2'] as const).forEach(dir => {
                                const item = sig.bandeauStation?.[dir];
                                if (!item) return;
                                rows.push({
                                    ...baseRow,
                                    'Date de Réalisation': completionDate,
                                    'Direction/Équipement/Accès': dir,
                                    'Élément': 'Bandeau Station',
                                    'Statut': statusTranslations[item.status] || item.status,
                                    'Description Adhésif': item.dimensions || '',
                                    'Commentaire': item.comment || '',
                                    'Note Photo': item.photo_note || '',
                                    'Photo Jointe': item.photo_base64 ? 'Oui' : 'Non'
                                });
                                const dirContentStatus = item.directionContent ?? 'NotChecked';
                                rows.push({
                                    ...baseRow,
                                    'Date de Réalisation': completionDate,
                                    'Direction/Équipement/Accès': dir,
                                    'Élément': 'Bandeau Station - Contenu direction',
                                    'Statut': statusTranslations[dirContentStatus] || dirContentStatus,
                                    'Description Adhésif': '',
                                    'Commentaire': '',
                                });
                                const stationNameStatus = item.stationNameContent ?? 'NotChecked';
                                rows.push({
                                    ...baseRow,
                                    'Date de Réalisation': completionDate,
                                    'Direction/Équipement/Accès': dir,
                                    'Élément': 'Bandeau Station - Nom de la station',
                                    'Statut': statusTranslations[stationNameStatus] || stationNameStatus,
                                    'Description Adhésif': '',
                                    'Commentaire': '',
                                });
                            });
                        }
                        break;
                    }
                }
            }
        }
        
        // Aucune ligne : rien à télécharger (comportement inchangé).
        if (rows.length === 0) return null;

        // --- TRI : Ligne → Station (physique) → Direction → Élément ---
        //
        // L'ajout du niveau "Direction/Équipement/Accès" (étape 4) est le correctif
        // principal : sans lui, les lignes de directions différentes s'intercalaient
        // dès qu'elles partageaient le même nom d'Élément (ex: "DAT 01").
        const lineRank = new Map([
            ['A', 1],
            ['B', 2],
            ['C', 3],
            ['TRAM', 4],
            ['TELEO', 5],
            ['', 99], // Autres / P+R
        ]);

        rows.sort((a, b) => {
            // 1. Ligne (A → B → C → TRAM → TELEO → Autres)
            const rankA = lineRank.get(a.Ligne) ?? 99;
            const rankB = lineRank.get(b.Ligne) ?? 99;
            if (rankA !== rankB) return rankA - rankB;

            // 2. Ordre physique de la station sur sa ligne (rang commun)
            if (CSV_PHYSICAL_ORDER_LINES.has(a.Ligne)) {
                const idxA = physicalStationIndex(a.Ligne, a.Lieu) ?? 999;
                const idxB = physicalStationIndex(a.Ligne, b.Lieu) ?? 999;
                if (idxA !== idxB) return idxA - idxB;
            }

            // 3. Fallback alphabétique sur le nom de station
            const lieuCmp = a.Lieu.localeCompare(b.Lieu, 'fr');
            if (lieuCmp !== 0) return lieuCmp;

            // 4. Direction / Équipement / Accès  ← correctif du regroupement
            //    Garantit que tous les items d'une direction sont contigus
            //    avant de comparer les éléments individuels.
            const dirCmp = (a['Direction/Équipement/Accès'] ?? '').localeCompare(
                b['Direction/Équipement/Accès'] ?? '',
                'fr',
                { sensitivity: 'base' },
            );
            if (dirCmp !== 0) return dirCmp;

            // 5. Nom de l'élément (DAT 01, DAT 02, Totem, BIV…)
            return a['Élément'].localeCompare(b['Élément'], 'fr');
        });

        // --- CONSTRUCTION CSV ---
        // buildGroupedCsvRows insère automatiquement :
        //   • une ligne vide entre chaque station
        //   • une ligne séparatrice entre les directions d'une même station
        // Le Lieu et la Ligne sont répétés sur les séparateurs pour que
        // les filtres Excel restent cohérents sur toutes les colonnes.
        const headerKeys: (keyof CsvRow)[] = [
            'Date de l\'export', 'Date de Réalisation', 'Lieu', 'Type d\'Audit', 'Ligne', 'Mode',
            'Direction/Équipement/Accès', 'Élément', 'Statut', 'Repère', 'Description Adhésif',
            'Localisation Adhésif', 'Photo Jointe', 'Note Photo', 'Commentaire', 'Inventaire station',
        ];

        const finalCsvRowsForStringify = buildGroupedCsvRows(rows, headerKeys);

        return [
            '\uFEFF' + headerKeys.join(','), // BOM for UTF-8
            ...finalCsvRowsForStringify.map(row => headerKeys.map(fieldName => escapeCsv(row ? row[fieldName] : '')).join(','))
        ].join('\n') + '\n\n"Généré avec AuditRef, créé par Florent PEREZ"';
};

export const exportLieuxToCsv = (lieux: Lieu[], references: SignageReference[], fileName: string): { success: boolean; error?: string } => {
    try {
        const content = buildLieuxCsvContent(lieux, references);
        if (content !== null) downloadFile(content, fileName, 'text/csv;charset=utf-8;');
        return { success: true };
    } catch (error) {
        console.error("Failed to export to CSV:", error);
        return { success: false, error: error instanceof Error ? error.message : 'Une erreur inconnue est survenue' };
    }
};

// =================================================================
// SECTION: MAINTENANCE LIST EXPORT
// =================================================================

export const exportMaintenanceListToCsv = (items: MaintenanceItem[], fileName: string): { success: boolean; error?: string } => {
    try {
        const headerKeys = ['Lieu', 'Ligne', 'Type d\'Audit', 'Élément', 'Contexte', 'Adhésif', 'Statut'];
        const rows = items.map(item => {
            const categoryConfig = item.category ? AUDIT_CATEGORIES.find(c => c.key === item.category) : undefined;
            const moduleConfig = item.auditType ? AUDIT_MODULES_CONFIG.find(m => m.type === item.auditType) : undefined;
            
            const status = item.status === 'Absent' ? 'Absent' : 
                           item.status === 'ToBeReplaced' ? 'À remplacer' : item.status;

            return {
                'Lieu': item.lieuName,
                'Ligne': categoryConfig?.shortLabel || '',
                'Type d\'Audit': moduleConfig?.shortLabel || '',
                'Élément': item.elementName,
                'Contexte': item.context,
                'Adhésif': item.adhesiveName,
                'Statut': status,
            };
        });

        const csvContent = [
            '\uFEFF' + headerKeys.join(','), // BOM for UTF-8
            ...rows.map(row => Object.values(row).map(escapeCsv).join(','))
        ].join('\n');

        downloadFile(csvContent, fileName, 'text/csv;charset=utf-8;');
        return { success: true };
    } catch (error) {
        console.error("Failed to export maintenance list:", error);
        return { success: false, error: error instanceof Error ? error.message : 'Erreur inconnue' };
    }
};
