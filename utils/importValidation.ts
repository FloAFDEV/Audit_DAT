// utils/importValidation.ts
// =================================================================
// VALIDATION STRUCTURELLE D'UN IMPORT (sauvegarde JSON, restauration)
// -----------------------------------------------------------------
// Un import REMPLACE toute la table `lieux` : rien ne doit être écrit tant
// que le contenu n'a pas été vérifié de bout en bout. Ce module vérifie
// chaque conteneur que l'application parcourt (au démarrage, dans les
// migrations, les formulaires et les exports) — un `null` à la place d'un
// module, d'une liste de stations ou d'une fiche d'adhésifs suffisait
// auparavant à rendre l'application impossible à démarrer.
//
// Volontairement permissif sur les champs facultatifs et sur les valeurs
// de statut (les anciennes sauvegardes doivent rester restaurables) ;
// strict sur l'identité (id) et sur la forme des collections.
// =================================================================

import { AuditModuleType } from '../types';

export type ImportValidation = { ok: true; error?: undefined } | { ok: false; error: string };

type Obj = Record<string, unknown>;

const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const MODULE_TYPES = new Set<string>(Object.values(AuditModuleType));

class InvalidImport extends Error {}

const fail = (where: string, what: string): never => {
    throw new InvalidImport(`${where} : ${what}.`);
};

/** Liste d'objets portant chacun un identifiant non vide.
 *  `label` : la collection (« stations ») ; `item` : un élément (« station »). */
const objectList = (value: unknown, where: string, label: string, item: string, { requireId = true } = {}): Obj[] => {
    if (!Array.isArray(value)) fail(where, `${label} absent(e)s ou mal formé(e)s`);
    (value as unknown[]).forEach((entry, i) => {
        if (!isObject(entry)) fail(`${where}, ${item} n°${i + 1}`, 'élément vide ou mal formé');
        if (requireId && !isNonEmptyString((entry as Obj).id)) fail(`${where}, ${item} n°${i + 1}`, 'identifiant manquant');
    });
    return value as Obj[];
};

/** Carte { idAdhésif: statut } — valeurs textuelles uniquement. */
const statusMap = (value: unknown, where: string, label = 'adhésifs') => {
    if (!isObject(value)) fail(where, `${label} absents ou mal formés`);
    for (const [key, status] of Object.entries(value as Obj)) {
        if (typeof status !== 'string') fail(where, `statut de l'adhésif « ${key} » invalide`);
    }
};

const optionalStatusMap = (value: unknown, where: string, label: string) => {
    if (value !== undefined && value !== null) statusMap(value, where, label);
};

const optionalPhoto = (holder: Obj, where: string) => {
    const photo = holder.photo_base64;
    if (photo !== undefined && photo !== null && typeof photo !== 'string') fail(where, 'photo mal formée');
};

const optionalStringList = (value: unknown, where: string, label: string) => {
    if (value === undefined) return;
    if (!Array.isArray(value) || value.some(v => typeof v !== 'string')) fail(where, `${label} mal formé(e)s`);
};

const SINGLE_EQUIPMENTS = ['totem', 'bandeauStation'] as const;
const LIST_EQUIPMENTS = ['biv', 'planReseau', 'planQuartier', 'hap'] as const;
/** Sens parcourus au démarrage (store.ts::init) : tous deux obligatoires. */
const LIST_DIRECTIONS = ['meett', 'pdj'] as const;

const validateSignaletique = (sig: unknown, where: string) => {
    if (sig === undefined || sig === null) return; // initialisée au démarrage si absente
    if (!isObject(sig)) fail(where, 'équipements de station mal formés');
    const s = sig as Obj;
    for (const key of SINGLE_EQUIPMENTS) {
        const group = s[key];
        if (group === undefined) continue;
        if (!isObject(group)) fail(where, `équipements « ${key} » mal formés`);
        for (const [dir, eq] of Object.entries(group as Obj)) {
            // Tableau toléré : ancien format (avant V7) converti au démarrage.
            if (Array.isArray(eq)) continue;
            if (!isObject(eq)) fail(where, `équipement « ${key} / ${dir} » mal formé`);
            optionalPhoto(eq as Obj, `${where}, ${key} / ${dir}`);
        }
    }
    for (const key of LIST_EQUIPMENTS) {
        const group = s[key];
        if (group === undefined) continue;
        if (!isObject(group)) fail(where, `équipements « ${key} » mal formés`);
        const g = group as Obj;
        const dirs = new Set<string>([...LIST_DIRECTIONS, ...Object.keys(g)]);
        for (const dir of dirs) {
            objectList(g[dir], `${where}, ${key} / ${dir}`, 'équipements', 'équipement', { requireId: false })
                .forEach((eq, i) => optionalPhoto(eq, `${where}, ${key} / ${dir} n°${i + 1}`));
        }
    }
};

const validateModeData = (data: Obj, where: string) => {
    objectList(data.stations, where, 'stations', 'station').forEach((station, si) => {
        const sw = `${where}, station n°${si + 1}`;
        objectList(station.directions, sw, 'directions', 'direction').forEach((direction, di) => {
            const dw = `${sw}, direction n°${di + 1}`;
            objectList(direction.dats, dw, 'DAT', 'DAT').forEach((dat, i) => statusMap(dat.adhesives, `${dw}, DAT n°${i + 1}`));
        });
        validateSignaletique(station.signaletique, sw);
        optionalStringList(station.lines, sw, 'lignes');
    });
};

const validatePr = (data: Obj, where: string) => {
    objectList(data.zones, where, 'zones', 'zone').forEach((zone, zi) => {
        const zw = `${where}, zone n°${zi + 1}`;
        objectList(zone.equipments, zw, 'bornes', 'borne').forEach((eq, i) => {
            statusMap(eq.adhesives, `${zw}, borne n°${i + 1}`);
            optionalStringList(eq.adhesiveIds, `${zw}, borne n°${i + 1}`, 'adhésifs de la borne');
        });
    });
};

const validateEca = (data: Obj, where: string) => {
    objectList(data.ecas, where, 'équipements', 'équipement').forEach((eca, i) => {
        statusMap(eca.adhesives, `${where}, équipement n°${i + 1}`);
        optionalStatusMap(eca.archivedAdhesives, `${where}, équipement n°${i + 1}`, 'adhésifs archivés');
    });
};

const validatePmr = (data: Obj, where: string) => {
    objectList(data.adhesives, where, 'adhésifs au sol', 'adhésif').forEach((a, i) => optionalPhoto(a, `${where}, adhésif n°${i + 1}`));
};

const validateCognitive = (data: Obj, where: string) => {
    objectList(data.pictograms, where, 'pictogrammes', 'pictogramme');
};

const validatePlanQuartier = (data: Obj, where: string) => {
    objectList(data.occurrences, where, 'exemplaires', 'exemplaire').forEach((occ, i) => {
        const ow = `${where}, exemplaire n°${i + 1}`;
        if (occ.photos !== undefined) {
            objectList(occ.photos, ow, 'photos', 'photo', { requireId: false }).forEach((p, pi) => {
                if (typeof p.base64 !== 'string') fail(`${ow}, photo n°${pi + 1}`, 'image absente');
            });
        }
        if (occ.previousConstats !== undefined) objectList(occ.previousConstats, ow, 'constats précédents', 'constat', { requireId: false });
        optionalStringList(occ.companionReferenceIds, ow, 'références associées');
    });
};

const VALIDATORS: Record<AuditModuleType, (data: Obj, where: string) => void> = {
    [AuditModuleType.DAT]: validateModeData,
    [AuditModuleType.SIGNALETIQUE]: validateModeData,
    [AuditModuleType.PR]: validatePr,
    [AuditModuleType.ECA]: validateEca,
    [AuditModuleType.PMR_FLOOR_ADHESIVE]: validatePmr,
    [AuditModuleType.COGNITIVE_PICTOGRAMS]: validateCognitive,
    [AuditModuleType.PLAN_QUARTIER]: validatePlanQuartier,
};

/**
 * Vérifie l'ensemble des lieux d'un import AVANT toute écriture.
 * Refuse : un fichier sans station, un lieu ou un module vide, un type de
 * module inconnu, des données de module absentes et toute collection mal
 * formée. Le message situe le premier défaut rencontré.
 */
export const validateImportedLieux = (lieux: unknown): ImportValidation => {
    try {
        if (!Array.isArray(lieux)) fail('Fichier', 'liste des stations absente');
        const list = lieux as unknown[];
        if (list.length === 0) fail('Fichier', 'aucune station — un import vide remplacerait toutes les données');
        const seen = new Set<string>();
        list.forEach((lieu, li) => {
            const lw = `Station n°${li + 1}`;
            if (!isObject(lieu)) fail(lw, 'entrée vide ou mal formée');
            const l = lieu as Obj;
            if (!isNonEmptyString(l.id)) fail(lw, 'identifiant manquant');
            const id = l.id as string;
            if (seen.has(id)) fail(lw, `identifiant « ${id} » en double`);
            seen.add(id);
            if (typeof l.name !== 'string') fail(lw, 'nom manquant');
            const name = `${lw} « ${l.name as string} »`;
            objectList(l.modules, name, 'modules', 'module').forEach((module, mi) => {
                const mw = `${name}, module n°${mi + 1}`;
                if (!isNonEmptyString(module.type) || !MODULE_TYPES.has(module.type)) fail(mw, 'type d\'audit inconnu');
                if (!isObject(module.data)) fail(mw, 'données d\'audit absentes');
                VALIDATORS[module.type as AuditModuleType](module.data as Obj, `${mw} (${module.type as string})`);
            });
        });
        return { ok: true };
    } catch (error) {
        if (error instanceof InvalidImport) return { ok: false, error: error.message };
        throw error;
    }
};
