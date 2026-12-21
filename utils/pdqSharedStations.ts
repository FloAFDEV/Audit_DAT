// utils/pdqSharedStations.ts
// Stations communes à deux lignes dont les plans de quartier sont VOLONTAIREMENT
// recensés sur le module d'UNE seule ligne (jamais recopiés, jamais migrés).
// Le module de l'autre ligne n'est ni « non renseigné » ni un manque de données.
export const PDQ_SHARED_STATION_OWNER: Readonly<Record<string, string>> = {
    'B|Jean-Jaurès': 'A',
};

/** Ligne qui porte les plans de quartier de cette station commune, si ce module n'est pas la sienne. */
export const pdqSharedOwnerLine = (line: string | undefined, stationName: string | undefined): string | undefined =>
    line && stationName ? PDQ_SHARED_STATION_OWNER[`${line}|${stationName}`] : undefined;

export const pdqSharedStatusText = (ownerLine: string): string => `Recensés sur la ligne ${ownerLine} (station commune)`;
