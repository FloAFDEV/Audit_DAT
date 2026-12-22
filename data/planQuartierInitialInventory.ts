// data/planQuartierInitialInventory.ts
// =================================================================
// Premier jeu de données connu pour l'audit Plans de quartier (+ PEM 3D),
// PAS un inventaire exhaustif (cf. types.ts::PlanQuartierData). Chaque
// entrée décrit un GROUPE d'exemplaires identiques à seeder sur UNE
// station/ligne — jamais une modification du référentiel (les modelId
// utilisés référencent les 4 modèles figés de data/signage_seed.ts).
//
// Nombre et emplacement de chaque exemplaire sont donnés (premier
// recensement) — seul leur état (OK / Absent / À remplacer) reste à
// contrôler sur le terrain, exactement comme pour les autres audits
// visuels. Jean-Jaurès (pôle A/B) et Arènes (pôle A/T1) sont rattachés
// à la Ligne A ci-dessous ; les codes "2026", "2026b", "N2026" ne sont
// pas interprétés (millésime ou lot d'impression inconnu) : conservés
// tels quels dans `comment`, jamais traduits en une donnée devinée.
// =================================================================
import { AdhesiveStatus, PlanQuartierOccurrence } from '../types';

export interface PlanQuartierInitialEntry {
    /** Doit correspondre exactement à Station.name (data/stationRegistry.ts). */
    stationName: string;
    line: 'A' | 'B' | 'C' | 'TRAM' | 'TELEO' | 'AEROPORT';
    modelId: string;
    quantity: number;
    comment?: string;
    location?: string;
    measuredDimensions?: { width: number; height: number; unit: 'cm' | 'mm' };
    /** Support extérieur du plan (totem, ascenseur extérieur) — contexte
     *  d'implantation, jamais un couplage avec un autre élément du support. */
    implantationContext?: PlanQuartierOccurrence['implantationContext'];
}

export const PLAN_QUARTIER_INITIAL_INVENTORY: PlanQuartierInitialEntry[] = [
    // --- Plans de quartier plastifiés ---
    // NB : les plans posés sur les caisses automatiques de P+R (Arènes,
    // Argoulets, Balma-Gramont, Basso Cambo, Borderouge, Ramonville,
    // Oncopole) ne figurent PAS dans cette liste, mais ils appartiennent
    // bien au patrimoine Plans de quartier : ils sont dérivés de la
    // structure P+R elle-même (un exemplaire par équipement de type CA),
    // par store.ts::migratePrCaisseAutoPlansDeQuartier. Les lister ici en
    // dur les dupliquerait, et figerait une quantité qui doit suivre le
    // parc réel de caisses automatiques.
    { stationName: 'Marengo-SNCF', line: 'A', modelId: 'pdq-78x100', quantity: 1, location: 'Totem', implantationContext: 'totem', comment: 'Réf. terrain : 2026b' },
    { stationName: 'Marengo-SNCF', line: 'A', modelId: 'pdq-adhesif', quantity: 1, location: 'Intérieur station', comment: 'Réf. terrain : 78x120 2026b' },
    { stationName: 'Saint-Cyprien - République', line: 'A', modelId: 'pdq-78x100', quantity: 3, location: 'Totem', implantationContext: 'totem', comment: 'Réf. terrain : 2026' },
    // 78x120 sans emplacement plus précis connu que « en station » : le
    // catalogue (data/signage_seed.ts) décrit déjà ce modèle comme posé sous
    // cadre aluminium par défaut (hors agence commerciale, listée séparément
    // avec sa propre localisation) — label repris tel quel, rien d'inventé.
    { stationName: 'Saint-Cyprien - République', line: 'A', modelId: 'pdq-78x120', quantity: 1, location: 'Cadre aluminium', comment: 'Réf. terrain : 2026' },
    // 78x120 partout, jamais 78x119 (mesure terrain erronée, corrigée).
    { stationName: 'Empalot', line: 'B', modelId: 'pdq-78x120', quantity: 1, location: 'Cadre aluminium', comment: 'Réf. terrain : 2026b' },
    { stationName: 'François Verdier', line: 'B', modelId: 'pdq-78x120', quantity: 1, location: 'Cadre aluminium', comment: 'Réf. terrain : 2026' },
    { stationName: 'François Verdier', line: 'B', modelId: 'pdq-78x100', quantity: 1, location: 'Totem', implantationContext: 'totem', comment: 'Réf. terrain : 2026' },
    { stationName: 'Jean-Jaurès', line: 'A', modelId: 'pdq-78x100', quantity: 2, location: 'Totem', implantationContext: 'totem', comment: 'Réf. terrain : N2026' },
    { stationName: 'Jean-Jaurès', line: 'A', modelId: 'pdq-78x120', quantity: 3, location: 'Mezzanine', comment: 'Réf. terrain : N2026' },
    { stationName: 'Jeanne d\'Arc', line: 'B', modelId: 'pdq-78x100', quantity: 3, location: 'Totem', implantationContext: 'totem', comment: 'Réf. terrain : 2026' },
    { stationName: 'Jeanne d\'Arc', line: 'B', modelId: 'pdq-78x120', quantity: 1, location: 'Cadre aluminium', comment: 'Réf. terrain : 2026' },
    { stationName: 'Faculté de Pharmacie', line: 'B', modelId: 'pdq-78x120', quantity: 1, location: 'Intérieur station', comment: 'Réf. terrain : 2026' },
    // Université Paul Sabatier : pôle Métro B / Téléo, deux Station.name
    // distincts pour le même lieu physique (lieuName commun) — la ligne B
    // orthographie "Paul Sabatier", le Téléo "Paul-Sabatier" (registre).
    // Les deux 78x100 sont sur les édicules des deux sorties, distinguées par
    // la sortie qu'elles desservent (et non par un numéro d'exemplaire).
    { stationName: 'Université Paul Sabatier', line: 'B', modelId: 'pdq-78x100', quantity: 1, location: 'Totem — sortie côté Fac', implantationContext: 'totem' },
    { stationName: 'Université Paul Sabatier', line: 'B', modelId: 'pdq-78x100', quantity: 1, location: 'Totem — sortie côté gare bus', implantationContext: 'totem' },
    // Deux 78x120 en station : l'emplacement précis du second reste à
    // confirmer au terrain — jamais recopié de celui du premier.
    { stationName: 'Université Paul Sabatier', line: 'B', modelId: 'pdq-78x120', quantity: 1, location: 'Intérieur station' },
    { stationName: 'Université Paul Sabatier', line: 'B', modelId: 'pdq-78x120', quantity: 1, location: 'Cadre aluminium' },
    { stationName: 'Université Paul-Sabatier', line: 'TELEO', modelId: 'pdq-78x120', quantity: 1, location: 'Cadre aluminium' },
    { stationName: 'Saint-Michel - Marcel Langer', line: 'B', modelId: 'pdq-78x100', quantity: 2, location: 'Totem', implantationContext: 'totem' },
    { stationName: 'Saint-Michel - Marcel Langer', line: 'B', modelId: 'pdq-78x120', quantity: 1, location: 'Intérieur station' },
    { stationName: 'Ramonville', line: 'B', modelId: 'pdq-78x100', quantity: 1, location: 'Entrée bus' },
    { stationName: 'Ramonville', line: 'B', modelId: 'pdq-78x100', quantity: 1, location: 'Entrée square' },
    // --- 78×100 extérieur : relevé totems / ascenseurs extérieurs (lignes A
    // et B, oct. 2026, en cours) — complète les exemplaires ci-dessus. Le
    // support (totem, ascenseur) n'est qu'un contexte d'implantation : tout
    // autre élément posé dessus (pictogramme cognitif…) reste un inventaire
    // séparé. Les 78×100 / 78×120 en station feront l'objet d'une autre passe.
    // Bagatelle (confirmé par le responsable métier) : 2 totems physiques et
    // 3 plans, tous en 78×100 plastifié, rue Henri Desbals — 1 par totem
    // (directions Basso Cambo / Balma-Gramont) + 1 sur caisson d'ascenseur
    // extérieur. Ordre FIGÉ (clé de semis = rang) : totem, ascenseur, totem.
    { stationName: 'Bagatelle', line: 'A', modelId: 'pdq-78x100', quantity: 1, location: 'Totem — vers Basso Cambo', implantationContext: 'totem', comment: 'Plastifié · rue Henri Desbals' },
    { stationName: 'Bagatelle', line: 'A', modelId: 'pdq-78x100', quantity: 1, location: 'Ascenseur extérieur', implantationContext: 'ascenseur-exterieur', comment: 'Plastifié · rue Henri Desbals (caisson d\'ascenseur)' },
    { stationName: 'Bagatelle', line: 'A', modelId: 'pdq-78x100', quantity: 1, location: 'Totem — vers Balma-Gramont', implantationContext: 'totem', comment: 'Plastifié · rue Henri Desbals' },
    // Reynerie (confirmé) : 1 plan 78×100 plastifié sur totem ; localisation exacte à préciser au relevé.
    { stationName: 'Reynerie', line: 'A', modelId: 'pdq-78x100', quantity: 1, location: 'Totem', implantationContext: 'totem', comment: 'Plastifié · localisation exacte à préciser au relevé' },
    // La Vache (B, confirmé) : 2 plans 78×100 plastifiés, physiquement distincts,
    // chacun sur un TOTEM situé dans un édicule extérieur (l'édicule reste dans la localisation).
    { stationName: 'La Vache', line: 'B', modelId: 'pdq-78x100', quantity: 1, location: 'Totem — édicule côté gare d\'échange bus', implantationContext: 'totem', comment: 'Plastifié' },
    { stationName: 'La Vache', line: 'B', modelId: 'pdq-78x100', quantity: 1, location: 'Totem — édicule côté square, rue Verlaine', implantationContext: 'totem', comment: 'Plastifié' },
    { stationName: 'Mermoz', line: 'A', modelId: 'pdq-78x100', quantity: 1, location: 'Totem', implantationContext: 'totem' },
    { stationName: 'Mermoz', line: 'A', modelId: 'pdq-78x100', quantity: 1, location: 'Ascenseur extérieur', implantationContext: 'ascenseur-exterieur' },
    { stationName: 'Patte d\'Oie', line: 'A', modelId: 'pdq-78x100', quantity: 2, location: 'Totem', implantationContext: 'totem' },
    { stationName: 'Patte d\'Oie', line: 'A', modelId: 'pdq-78x100', quantity: 1, location: 'Ascenseur extérieur', implantationContext: 'ascenseur-exterieur' },
    { stationName: 'Esquirol', line: 'A', modelId: 'pdq-78x100', quantity: 2, location: 'Totem', implantationContext: 'totem' },
    { stationName: 'Capitole', line: 'A', modelId: 'pdq-78x100', quantity: 2, location: 'Totem', implantationContext: 'totem' },
    { stationName: 'Jolimont', line: 'A', modelId: 'pdq-78x100', quantity: 1, location: 'Ascenseur extérieur', implantationContext: 'ascenseur-exterieur' },
    { stationName: 'Roseraie', line: 'A', modelId: 'pdq-78x100', quantity: 1, location: 'Totem', implantationContext: 'totem' },
    // Arènes (métro A) : deux totems, chacun avec un plan 78x100 et un
    // pictogramme cognitif (cf. data/cognitive_pictograms.ts).
    { stationName: 'Arènes', line: 'A', modelId: 'pdq-78x100', quantity: 1, location: 'Totem — escalier gauche (côté agence)', implantationContext: 'totem' },
    { stationName: 'Arènes', line: 'A', modelId: 'pdq-78x100', quantity: 1, location: 'Totem — escalier droit (côté entrée métro)', implantationContext: 'totem' },
    { stationName: 'Borderouge', line: 'B', modelId: 'pdq-78x100', quantity: 2, location: 'Totem', implantationContext: 'totem' },
    { stationName: 'Trois Cocus', line: 'B', modelId: 'pdq-78x100', quantity: 2, location: 'Totem', implantationContext: 'totem' },
    { stationName: 'Barrière de Paris', line: 'B', modelId: 'pdq-78x100', quantity: 2, location: 'Totem', implantationContext: 'totem' },
    { stationName: 'Minimes - Claude Nougaro', line: 'B', modelId: 'pdq-78x100', quantity: 3, location: 'Totem', implantationContext: 'totem' },
    { stationName: 'Canal du Midi', line: 'B', modelId: 'pdq-78x100', quantity: 1, location: 'Totem', implantationContext: 'totem' },
    { stationName: 'Compans-Caffarelli', line: 'B', modelId: 'pdq-78x100', quantity: 3, location: 'Totem', implantationContext: 'totem' },
    { stationName: 'Carmes', line: 'B', modelId: 'pdq-78x100', quantity: 2, location: 'Totem', implantationContext: 'totem' },
    { stationName: 'Palais de Justice', line: 'B', modelId: 'pdq-78x100', quantity: 2, location: 'Totem', implantationContext: 'totem' },
    { stationName: 'Saint-Agne - SNCF', line: 'B', modelId: 'pdq-78x100', quantity: 1, location: 'Totem', implantationContext: 'totem' },
    { stationName: 'Saouzelong', line: 'B', modelId: 'pdq-78x100', quantity: 1, location: 'Totem', implantationContext: 'totem' },
    { stationName: 'Rangueil', line: 'B', modelId: 'pdq-78x100', quantity: 1, location: 'Totem', implantationContext: 'totem' },

    // Silos des P+R : un exemplaire sous cadre aluminium au rez-de-chaussée
    // de chaque silo (le 78x120 plastifié EST le modèle encadré).
    { stationName: 'Argoulets', line: 'A', modelId: 'pdq-78x120', quantity: 1, location: 'Silo P+R — RDC, cadre aluminium' },
    { stationName: 'Balma-Gramont', line: 'A', modelId: 'pdq-78x120', quantity: 1, location: 'Silo P+R — RDC, cadre aluminium' },

    // --- Vitrophanie (vitrine d'agence commerciale) ---
    { stationName: 'Jean-Jaurès', line: 'A', modelId: 'pdq-vitrophanie', quantity: 1, location: 'Agence commerciale', comment: 'Réf. terrain : N2026' },

    // --- PEM 3D (120×80, Dibond) ---
    { stationName: 'Jean-Jaurès', line: 'A', modelId: 'pem3d-120x80', quantity: 1, comment: 'JEAN_JAURES_120X80_V05_tisseo_v3_16-06-2026_imp' },
    // Pupitre : mode de pose propre à CES exemplaires, pas une caractéristique
    // du modèle PEM 3D (ailleurs il est fixé au mur ou collé) — il vit donc sur
    // l'implantation, jamais sur la fiche de référence.
    { stationName: 'Ramonville', line: 'B', modelId: 'pem3d-120x80', quantity: 1, location: 'Pupitre · dos gris RAL 7016', comment: 'RAMONVILLE_120X80_V05_tisseo_v4_01-09-2026_imp' },
    { stationName: 'Borderouge', line: 'B', modelId: 'pem3d-120x80', quantity: 1, location: 'Pupitre · dos gris RAL 7016' },
    { stationName: 'Argoulets', line: 'A', modelId: 'pem3d-120x80', quantity: 1 },
    { stationName: 'Basso Cambo', line: 'A', modelId: 'pem3d-120x80', quantity: 1 },
    // Basso Cambo (confirmé par le responsable métier) : 1 plan 78×120 dibond fixé au grillage vers P+R2.
    { stationName: 'Basso Cambo', line: 'A', modelId: 'pdq-78x120-dibond', quantity: 1, location: 'Fixé au grillage vers P+R2' },
    { stationName: 'Balma-Gramont', line: 'A', modelId: 'pem3d-120x80', quantity: 1 },
    // Arènes : trois PEM 3D réels, géo-orientés différemment — distingués
    // par leur implantation connue, jamais par un numéro d'exemplaire.
    { stationName: 'Arènes', line: 'A', modelId: 'pem3d-120x80', quantity: 1, comment: 'Proche agence / ascenseur' },
    { stationName: 'Arènes', line: 'A', modelId: 'pem3d-120x80', quantity: 1, comment: 'Côté gare bus' },
    { stationName: 'Arènes', line: 'A', modelId: 'pem3d-120x80', quantity: 1, comment: 'Côté amphithéâtre / Tram' },
    { stationName: 'Université Paul Sabatier', line: 'B', modelId: 'pem3d-120x80', quantity: 1, location: 'Pupitre · dos gris RAL 7016' },

    // --- PDQ 78x120 en agence commerciale (hors Marengo/Jean-Jaurès, déjà
    // listés ci-dessus avec leur station d'origine) ---
    // En agence, le plan est une vitrophanie posée sur la vitrine (adhésif,
    // impression recto verso, plastification) : modèle pdq-vitrophanie
    // (métier confirmé). Les occurrences déjà semées en pdq-adhesif sont
    // reclassées sur place (store.ts::migrateAgencePlanQuartierVitrophanie).
    // Aéroport Toulouse Blagnac : la station LAE n'est pas encore en
    // service (train à venir), mais l'agence commerciale, elle, est
    // toujours ouverte au public et équipée d'un plan de quartier 78x120.
    { stationName: 'Arènes', line: 'A', modelId: 'pdq-vitrophanie', quantity: 1, location: 'Agence commerciale', comment: 'Support à confirmer sur le terrain (plastifié ou adhésif selon la commande).' },
    // Dibond sur grillage : troisième 78x120 d'Arènes, distinct de celui de
    // l'agence (vitrophanie) et de celui de la caisse auto — même format, support
    // différent parce que l'implantation est en extérieur exposé.
    { stationName: 'Arènes', line: 'A', modelId: 'pdq-78x120-dibond', quantity: 1, location: 'P+R 2 (Arènes Est – Parking isolé) — sur grillage' },
    // Même principe à Borderouge : un plan Dibond fixé au grillage du P+R le
    // plus éloigné, distinct des deux adhésifs de caisse auto (déjà dérivés
    // de la structure P+R elle-même, cf. commentaire en tête de fichier).
    { stationName: 'Borderouge', line: 'B', modelId: 'pdq-78x120-dibond', quantity: 1, location: 'P+R 2 — le plus éloigné — fixation sur grillage' },
    { stationName: 'Basso Cambo', line: 'A', modelId: 'pdq-vitrophanie', quantity: 1, location: 'Agence commerciale', comment: 'Support à confirmer sur le terrain (plastifié ou adhésif selon la commande).' },
    { stationName: 'Aéroport Toulouse Blagnac', line: 'AEROPORT', modelId: 'pdq-vitrophanie', quantity: 1, location: 'Agence commerciale', comment: 'Support à confirmer sur le terrain (plastifié ou adhésif selon la commande).' },
];

/** DEFAULT_STATUS : les exemplaires seedés depuis cet inventaire initial
 *  n'ont pas encore de constat réel (premier recensement transcrit, pas
 *  encore un audit terrain) — statut Non contrôlé, jamais un OK inventé. */
export const PLAN_QUARTIER_INITIAL_STATUS = AdhesiveStatus.NotChecked;
