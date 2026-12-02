
import { SignaletiqueData, EquipmentStatus, EquipmentStatusType, TotemStatus, BivStatus, PlanReseauStatus, PlanQuartierStatus, HapStatus, BandeauStationStatus } from '../types';

/**
 * Cotes des équipements de station — source unique, reprise telle quelle par
 * les emplacements créés ci-dessous, la Nomenclature (hooks/useStats.ts), le
 * relevé d'audit (SignaletiqueAuditForm) et la correction des anciennes cotes
 * T1 (store.ts). Les emplacements déjà enregistrés gardent la cote qu'ils
 * portent ; les migrations historiques (db.ts, store.ts) gardent leurs
 * littéraux, qui décrivent l'état de l'époque.
 */
export const STATION_EQUIPMENT_DIMENSIONS = {
    totem: '61,6 x 91,6 cm',
    bandeau: '80x29 cm',
    planReseau: '80 x 100 cm',
    // Plan de quartier : cote métier validée sur le Tram T1 ; Aéroport
    // Express : 78 x 100 cm, cote encore à confirmer (cf. ci-dessous). Ces
    // plans de quai LAE (ligne « Plan de quartier (Aéroport Express) » de la
    // Nomenclature) sont distincts du plan recensé au module Plans de quartier
    // de l'aéroport (pdq-vitrophanie, agence commerciale). Leur rattachement
    // éventuel à un modèle du référentiel (pdq-78x100, plastifié) et leur
    // matière (vinyle ou plastifié) restent à confirmer sur le terrain :
    // comptage et matière inchangés en attendant.
    planQuartierTram: '80 x 100 cm',
    planQuartierAeroport: '78 x 100 cm',
} as const;

const createTotemStatus = (): TotemStatus => ({
    status: 'NotChecked' as const,
    comment: '',
    dimensions: STATION_EQUIPMENT_DIMENSIONS.totem
});

const createBandeauStationStatus = (): BandeauStationStatus => ({
    status: 'NotChecked' as const,
    comment: '',
    dimensions: STATION_EQUIPMENT_DIMENSIONS.bandeau,
    directionContent: 'NotChecked' as const,
    stationNameContent: 'NotChecked' as const
});

const createInitialBivStatus = (count: number): BivStatus[] => {
    return Array.from({ length: count }, () => ({
        status: 'NotChecked' as const,
        comment: '',
        screenFunctioning: 'NotChecked' as const,
        whiteTextAdhesives: 'NotChecked' as const,
        ligneCaisson: 'NotChecked' as const,
        destinationCaisson: 'NotChecked' as const,
        attenteMinCaisson: 'NotChecked' as const,
        dureeApproxCaisson: 'NotChecked' as const,
        quaiCaisson: 'NotChecked' as const
    }));
};

const createInitialPlanReseauStatus = (count: number): PlanReseauStatus[] => {
    return Array.from({ length: count }, () => ({
        status: 'NotChecked' as const,
        comment: '',
        dimensions: STATION_EQUIPMENT_DIMENSIONS.planReseau,
        bannerStationName: 'NotChecked' as const,
        hap: 'NotChecked' as const
    }));
};

// Cote du Plan de Quartier, copiée dans chaque emplacement à sa création et
// reprise telle quelle par l'inventaire et les exports (bon de commande) :
//  - Tram T1 : 80 x 100 cm (cote métier validée ; les emplacements créés avec
//    l'ancienne valeur 83 x 100 cm sont corrigés par
//    store.ts::migrateT1PlanQuartierDimensions) ;
//  - Aéroport Express : 78 x 100 cm, cote réelle encore à confirmer —
//    inchangée tant qu'elle n'est pas arbitrée.
// L'affichage du relevé d'audit montre « 80 » quelle que soit la ligne
// (PLAN_QUARTIER_DISPLAY_DIMENSIONS, SignaletiqueAuditForm.tsx).
const createInitialPlanQuartierStatus = (count: number, line: 'TRAM' | 'AEROPORT'): PlanQuartierStatus[] => {
    const dimensions = line === 'TRAM' ? STATION_EQUIPMENT_DIMENSIONS.planQuartierTram : STATION_EQUIPMENT_DIMENSIONS.planQuartierAeroport;
    return Array.from({ length: count }, () => ({
        status: 'NotChecked' as const,
        comment: '',
        dimensions,
        bannerDirection: 'NotChecked' as const,
        hap: 'NotChecked' as const
    }));
};

const createInitialHapStatus = (count: number): HapStatus[] => {
    return Array.from({ length: count }, () => ({
        status: 'NotChecked' as const,
        comment: '',
    }));
};

// Nombre de HAP (fiches horaires) par station et par direction.
// La majorité des stations ont 1 HAP par direction.
// Modifier ici pour les stations ayant 2 HAP dans une direction.
const HAP_COUNTS: Record<string, { meett: number; pdj: number }> = {
    // Exemples de surcharge (décommenter/adapter selon le terrain) :
    // 'Cartoucherie': { meett: 2, pdj: 2 },
    // 'Arènes': { meett: 1, pdj: 1 },
};

export const getInitialSignaletiqueData = (stationName: string, line: 'TRAM' | 'AEROPORT'): SignaletiqueData => {
    // Default counts
    let bivMeett = 1;
    let bivPdj = 1;
    let planReseauMeett = 1;
    let planReseauPdj = 1;
    let planQuartierMeett = 1;
    let planQuartierPdj = 1;

    // Specific cases
    if (stationName === 'MEETT') {
        planReseauMeett = 3;
        planQuartierMeett = 3;
    }
    // Arènes (T1) : un seul plan de quartier, direction MEETT. Règle propre
    // aux plans de quartier — sans lien avec ses 2 DAT côté MEETT
    // (TRAM_SINGLE_DIRECTION_DATS) ; BIV, plan réseau et HAP inchangés.
    if (stationName === 'Arènes' && line === 'TRAM') {
        planQuartierPdj = 0;
    }

    const hapCountsMeett = HAP_COUNTS[stationName]?.meett ?? 1;
    const hapCountsPdj = HAP_COUNTS[stationName]?.pdj ?? 1;

    return {
        totem: {
            direction1: createTotemStatus(),
            direction2: createTotemStatus()
        },
        biv: {
            meett: createInitialBivStatus(bivMeett),
            pdj: createInitialBivStatus(bivPdj)
        },
        planReseau: {
            meett: createInitialPlanReseauStatus(planReseauMeett),
            pdj: createInitialPlanReseauStatus(planReseauPdj)
        },
        planQuartier: {
            meett: createInitialPlanQuartierStatus(planQuartierMeett, line),
            pdj: createInitialPlanQuartierStatus(planQuartierPdj, line)
        },
        hap: {
            meett: createInitialHapStatus(hapCountsMeett),
            pdj: createInitialHapStatus(hapCountsPdj)
        },
        bandeauStation: {
            direction1: createBandeauStationStatus(),
            direction2: createBandeauStationStatus()
        }
    };
};

/** Stations à plusieurs quais : le BIV y porte l'adhésif « Quai » sur le
 *  caisson (même liste que le formulaire Équipements Station). */
export const MULTI_QUAI_STATIONS: readonly string[] = ['Arènes', 'Odyssud'];
