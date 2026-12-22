
export enum AuditModuleType {
    DAT = 'DAT',
    PR = 'PR',
    ECA = 'ECA',
    PMR_FLOOR_ADHESIVE = 'PMR_FLOOR_ADHESIVE',
    COGNITIVE_PICTOGRAMS = 'COGNITIVE_PICTOGRAMS',
    SIGNALETIQUE = 'SIGNALETIQUE',
    /** Plans de quartier (+ PEM 3D) — famille d'audit à part entière,
     *  métro A/B/C + Tram T1 + Téléo. Référentiel figé dans le code
     *  (4 modèles : 78x100, 78x120, adhésif 78x120, PEM 3D 120x80
     *  dibond) ; le nombre d'exemplaires par station n'est PAS connu à
     *  l'avance et se construit au fil du recensement terrain (cf.
     *  PlanQuartierOccurrence.modelId optionnel). */
    PLAN_QUARTIER = 'PLAN_QUARTIER',
}

export enum TransportMode {
    METRO = 'METRO',
    TRAM = 'TRAM',
    TELEO = 'TELEO',
}

export type MetroLine = 'A' | 'B' | 'C';

export enum AdhesiveStatus {
    NotChecked = 'NotChecked',
    OK = 'OK',
    Absent = 'Absent',
    ToBeReplaced = 'ToBeReplaced',
    NotApplicable = 'NotApplicable',
}

export enum FloorAdhesiveStatus {
    NotChecked = 'NotChecked',
    OK = 'OK',
    ToBeReplaced = 'ToBeReplaced',
    /** PMR au sol uniquement : adhésif attendu mais manquant (anomalie). */
    Absent = 'Absent',
    /** ANCIEN statut PMR au sol (« À planifier »), plus proposé : conservé tel
     *  quel pour la compatibilité des relevés, sauvegardes et échanges
     *  existants — compté comme contrôlé, jamais comme anomalie, jamais
     *  converti automatiquement. À requalifier par l'agent. */
    ToPlan = 'ToPlan',
}

/** Statuts PMR au sol proposés au terrain (Non contrôlé = état initial). */
export const PMR_FLOOR_STATUSES: readonly FloorAdhesiveStatus[] = [
    FloorAdhesiveStatus.NotChecked, FloorAdhesiveStatus.OK, FloorAdhesiveStatus.ToBeReplaced, FloorAdhesiveStatus.Absent,
];
/** Statuts des pictogrammes cognitifs (inchangés). */
export const COGNITIVE_PICTOGRAM_STATUSES: readonly FloorAdhesiveStatus[] = [
    FloorAdhesiveStatus.NotChecked, FloorAdhesiveStatus.OK, FloorAdhesiveStatus.ToBeReplaced, FloorAdhesiveStatus.ToPlan,
];

export enum EquipmentType {
    BE = 'BE', // Borne Entrée
    BS = 'BS', // Borne Sortie
    CA = 'CA', // Caisse Auto
}

export enum EcaEquipmentType {
    TripodeEntree = "Tripode d'entrée",
    TripodeSortie = "Tripode de sortie",
    VantauxEntree = "Vantaux d'entrée",
    VantauxSortie = "Vantaux de sortie",
    VantauxReversible = "Vantaux réversible",
    PMRBras = "PMR à bras",
    PMRVantaux = "PMR à vantaux",
    PMRVantauxReversible = "PMR à vantaux réversible",
}

// 'AEROPORT' n'existe QUE comme valeur de Module.line (topologie réseau) —
// jamais comme clé de AuditCategory (couleurs/config visuelle), qui ne
// connaît que 'LAE' (cf. AUDIT_CATEGORIES, data/config.ts). Un ancien
// membre fantôme 'AEROPORT' a longtemps coexisté ici avec 'LAE', et 3
// endroits l'avaient à tort utilisé comme clé de catégorie — retiré (cf.
// passe DRY) : la CategoryIcon et la colonne CSV « Ligne » restaient
// vides pour les lignes Aéroport Express dans ces 3 cas précis.
export type AuditCategory = 'METRO_A' | 'METRO_B' | 'METRO_C' | 'TRAM' | 'TELEO' | 'PR' | 'LAE';

// =================================================================
// DATA STRUCTURES
// =================================================================

export interface Adhesive {
    id: string;
    name: string;
    description: string;
    referentiel: string;
    groupId?: string;
    groupName?: string;
    isDisabled?: boolean;
}

export interface PrAdhesive extends Adhesive {
    location: string;
}

export interface DAT {
    id: string;
    name: string;
    adhesives: { [key: string]: AdhesiveStatus };
    comment: string;
    completionDate?: string;
}

export interface Direction {
    id: string;
    name: string;
    dats: DAT[];
}

export enum EquipmentStatusType {
    OK = 'OK',
    DEGRADED = 'DEGRADED',
    ABSENT = 'ABSENT',
    TO_REPLACE = 'TO_REPLACE',
    HS = 'HS',
    NOT_APPLICABLE = 'NOT_APPLICABLE',
}

export interface EquipmentStatus {
    status: EquipmentStatusType | 'NotChecked';
    comment?: string;
    /** Photo affichée : copie annotée pour une photo prise avec original
     *  (table `photos`), photo historique sinon. */
    photo_base64?: string | null;
    photo_note?: string;
    photo_rotation?: number;
    /** Photo en cours dans la table `photos`. Absent : photo historique. */
    photo_id?: string;
    /** Date/heure de prise de vue retenue (ISO). */
    photo_taken_at?: string;
}

export interface TotemStatus extends EquipmentStatus {
    dimensions?: string; // "61,6 x 91,6 cm"
}

export interface BivStatus extends EquipmentStatus {
    screenFunctioning: EquipmentStatusType | 'NotChecked';
    whiteTextAdhesives: EquipmentStatusType | 'NotChecked';
    // Adhésifs IV sur le caisson
    ligneCaisson: EquipmentStatusType | 'NotChecked';        // 6,7x2cm
    destinationCaisson: EquipmentStatusType | 'NotChecked';  // 15,2x2cm
    attenteMinCaisson: EquipmentStatusType | 'NotChecked';   // 18,2x2cm
    dureeApproxCaisson: EquipmentStatusType | 'NotChecked';  // 22,4x1,5cm
    quaiCaisson: EquipmentStatusType | 'NotChecked';         // 6x2cm - multi-quais seulement (Arènes, Odyssud)
}

export interface PlanReseauStatus extends EquipmentStatus {
    dimensions?: string; // "80 x 100 cm"
    bannerStationName: EquipmentStatusType | 'NotChecked';
    hap: EquipmentStatusType | 'NotChecked';
}

export interface PlanQuartierStatus extends EquipmentStatus {
    dimensions?: string; // "80 x 100 cm" (Tram T1) ou "78 x 100 cm" (Aéroport Express)
    bannerDirection: EquipmentStatusType | 'NotChecked';
    hap: EquipmentStatusType | 'NotChecked';
}

export interface HapStatus extends EquipmentStatus {
    // Fiche horaire (HAP) - présence et état
}

export interface BandeauStationStatus extends EquipmentStatus {
    readonly dimensions: '80x29 cm';
    directionContent: EquipmentStatusType | 'NotChecked';
    stationNameContent: EquipmentStatusType | 'NotChecked';
}

export interface SignaletiqueData {
    totem: {
        direction1: TotemStatus;
        direction2: TotemStatus;
    };
    biv: {
        meett: BivStatus[];
        pdj: BivStatus[];
    };
    planReseau: {
        meett: PlanReseauStatus[];
        pdj: PlanReseauStatus[];
    };
    planQuartier: {
        meett: PlanQuartierStatus[];
        pdj: PlanQuartierStatus[];
    };
    hap: {
        meett: HapStatus[];
        pdj: HapStatus[];
    };
    bandeauStation: {
        direction1: BandeauStationStatus;
        direction2: BandeauStationStatus;
    };
}

export interface Station {
    id: string;
    name: string;
    code?: string;
    isFuture?: boolean;
    /** Lignes desservant cette station (métadonnée multi-ligne pour les hubs). */
    lines?: string[];
    directions: Direction[];
    lieuName?: string;
    signaletique?: SignaletiqueData;
    signaletiqueCompletionDate?: string;
    comment?: string;
}

export interface Equipment {
    id: string;
    name: string;
    type: EquipmentType;
    adhesives: { [key: string]: AdhesiveStatus };
    comment: string;
    completionDate?: string;
    // Surcharge optionnelle : restreint les adhésifs de CETTE borne à cette liste d'ids,
    // au lieu de la liste complète dérivée du `type`. Utilisé pour les cas particuliers
    // terrain (ex : borne ne portant qu'un seul adhésif). Absent = comportement standard.
    adhesiveIds?: string[];
}

export interface PrZone {
    id: string;
    name: string;
    equipments: Equipment[];
}

export interface Pr {
    id: string;
    name: string;
    zones: PrZone[];
}

export interface ECA {
    id: string;
    name: string;
    accessPoint: string;
    type: EcaEquipmentType;
    number: number;
    adhesives: { [key: string]: AdhesiveStatus };
    comment: string;
    isNotApplicable?: boolean;
    completionDate?: string;
    /** Position de l'équipement dans data/eca_data.ts (accès + numéro),
     *  figée à la première trace terrain : le lien avec la source tient même
     *  si l'accès ou le numéro est ensuite modifié. Clé complète : id du
     *  module + accès + numéro (le numéro seul n'est pas unique). */
    sourceRef?: { accessPoint: string; number: number };
    /** Correction terrain du type (sens et/ou catégorie), jamais écrasée par
     *  la source — cf. utils/ecaFieldCorrection.ts. */
    fieldTypeCorrection?: { initialType: EcaEquipmentType; correctedAt: string };
    /** Sens vérifié sur le terrain (date). Indépendant du type : aucun effet
     *  sur les comptages. */
    fieldVerifiedAt?: string;
    /** Statuts des adhésifs devenus inapplicables après un changement de
     *  type, conservés (jamais comptés : hors `adhesives`) et restaurés si
     *  le type y revient. */
    archivedAdhesives?: { [key: string]: AdhesiveStatus };
}

export interface EcaData {
    id: string;
    stationName: string;
    stationCode: string;
    ecas: ECA[];
}

export interface PMRFloorAdhesive {
    id: string;
    name: string;
    status: FloorAdhesiveStatus;
    /** Photo affichée : copie annotée (station · accès · date) pour une
     *  photo prise depuis la version avec originaux, photo historique sinon. */
    photo_base64?: string;
    photo_note?: string;
    photo_rotation?: number;
    /** Photo en cours dans la table `photos` (original conservé sur
     *  l'appareil de prise de vue). Absent : photo historique. */
    photo_id?: string;
    /** Date/heure de prise de vue retenue (ISO). */
    photo_taken_at?: string;
}

// =================================================================
// PHOTOS TERRAIN (PMR au sol, Équipements Station, plans de quartier T1)
// — table Dexie `photos`
// =================================================================
/** Origine de la date de prise de vue, par priorité décroissante. */
export type PhotoTakenAtSource = 'exif' | 'file' | 'validation';

/** Statut d'un enregistrement : la photo en cours d'un adhésif est
 *  'current' ; un remplacement, une suppression ou une réinitialisation
 *  conservent l'enregistrement (jamais d'effacement physique). */
export type FieldPhotoStatus = 'current' | 'replaced' | 'removed';

export interface FieldPhoto {
    id: string;
    // Rattachement
    lieuId: string;
    stationName: string;
    stationCode: string;
    moduleId: string;
    moduleName: string;
    /** Accès (PMR : tiré du nom du module) ou direction (Équipements
     *  Station) ; vide si aucun. */
    accessLabel: string;
    itemId: string;
    itemLabel: string;
    // Original reçu de l'appareil photo, octet pour octet
    original: ArrayBuffer;
    originalName: string;
    originalType: string;
    originalSize: number;
    originalSha256: string;
    // Prise de vue
    takenAt: string;
    takenAtSource: PhotoTakenAtSource;
    /** Rotation appliquée à l'original pour la copie annotée (0/90/180/270). */
    rotation: number;
    createdAt: string;
    status: FieldPhotoStatus;
    statusChangedAt?: string;
}

export interface PMRFloorAdhesiveData {
    id: string;
    stationName: string;
    stationCode: string;
    adhesives: PMRFloorAdhesive[];
    comment: string;
    completionDate?: string;
    isNotApplicable?: boolean;
    notApplicableReason?: string;
}

export interface CognitivePictogram {
    id: string;
    accessPointName: string;
    status: FloorAdhesiveStatus;
}

export interface CognitivePictogramData {
    id: string;
    stationName: string;
    stationCode: string;
    pictograms: CognitivePictogram[];
    comment: string;
    completionDate?: string;
}

// =================================================================
// PLANS DE QUARTIER (+ PEM 3D) — famille d'audit à part entière.
// -----------------------------------------------------------------
// Référentiel (signageReferences, scope.auditType === 'PDQ') : 4 modèles
// figés dans le code — jamais administrables. Audit : le nombre
// d'exemplaires par station n'est PAS un slot structurel connu à
// l'avance (contrairement à DAT/ECA) — c'est justement ce que le
// recensement terrain découvre. Une occurrence peut donc référencer un
// modèle catalogué (modelId) OU, tant qu'un objet trouvé sur le terrain
// n'a pas encore de modèle correspondant dans le code, porter sa propre
// description libre (adHocLabel/adHocSupport) — jamais bloquant, jamais
// une seconde zone : une occurrence ad hoc est comptée, détaillée par
// station, auditée et exportée exactement comme une occurrence
// cataloguée. Le passage d'ad hoc à catalogué se fait plus tard, par
// code + migration (jamais un formulaire d'administration).
// =================================================================

/** Constat archivé d'une occurrence — même principe que
 *  SignageReferenceVersion : previousConstats ne représente que des
 *  relevés passés, jamais une correction du constat courant. */
export interface PlanQuartierConstat {
    status: AdhesiveStatus;
    comment?: string;
    constatedAt: string; // ISO
}

/** UN exemplaire physique réellement recensé sur une station. */
export interface PlanQuartierOccurrence {
    id: string;
    /** Référence au catalogue (signageReferences, scope 'PDQ') — absent
     *  tant que l'objet trouvé ne correspond à aucun modèle codé. */
    modelId?: string;
    /** Description libre saisie au terrain quand modelId est absent —
     *  jamais une modification silencieuse du référentiel. */
    adHocLabel?: string;
    adHocSupport?: SignageSupport;
    /** Emplacement précis à la station (texte libre). */
    location?: string;
    /** Nature du support d'implantation — classification MÉTIER stable,
     *  distincte de `location` (texte libre, reformulable au terrain) :
     *  elle seule permet de répondre durablement à « combien de plans sur
     *  caisse automatique ? ». Absent = implantation en station (défaut
     *  rétrocompatible : tous les exemplaires antérieurs le sont). */
    // totem / ascenseur-exterieur : support extérieur d'un plan 78×100.
    // Le support n'est qu'un contexte : le plan reste un exemplaire
    // indépendant de tout autre élément posé sur le même support.
    implantationContext?: 'pr-caisse-auto' | 'abritram' | 'totem' | 'ascenseur-exterieur';
    /** Références du catalogue qui composent le MÊME exemplaire physique,
     *  jamais un exemplaire de plus (1 plan physique = 1 occurrence).
     *  Cas connu : le dos gris opaque contre-collé au verso d'un plan posé
     *  sur la vitre d'une caisse automatique (adca13). Ces pièces gardent
     *  leur comptage propre là où elles sont déjà suivies — ici on ne
     *  conserve que le lien, jamais un second plan de quartier. */
    companionReferenceIds?: string[];
    /** Dimension réellement mesurée, si divergente du modèle catalogué
     *  (ex. Empalot : modèle 78×120, mesuré 78×119) — ne remplace jamais
     *  la dimension du modèle, vit uniquement sur l'exemplaire. */
    measuredDimensions?: SignageDimensions;
    status: AdhesiveStatus;
    comment?: string;
    /** Réservé au chantier transversal « photos par occurrence » — 0..n,
     *  jamais limité à une seule. */
    photos?: { id: string; base64: string; note?: string; rotation?: number }[];
    constatedAt: string; // ISO — date du constat courant
    previousConstats?: PlanQuartierConstat[];
    /** Date du premier relevé — repère utile tant que modelId reste
     *  absent (« découvert le, à intégrer au référentiel »). */
    discoveredAt: string; // ISO
    /** Emplacement de l'inventaire initial (data/planQuartierInitialInventory.ts)
     *  dont cet exemplaire est issu : ligne|station|modèle#rang. Absent pour
     *  un exemplaire saisi sur le terrain. Permet au semis de reconnaître ses
     *  propres exemplaires (et de respecter une suppression volontaire). */
    seedKey?: string;
}

/** Données d'un module Plans de quartier — une entrée par station/ligne,
 *  même trio d'états que les anciens audits configurables (jamais vérifié /
 *  objet(s) trouvé(s) / vérifié-rien-trouvé) : occurrences: [] et
 *  lastCheckedAt absent = jamais vérifié ; occurrences non vide = objets
 *  constatés ; occurrences: [] et lastCheckedAt présent = vérifié, rien
 *  trouvé. */
export interface PlanQuartierData {
    id: string;
    stationName: string;
    stationCode: string;
    occurrences: PlanQuartierOccurrence[];
    lastCheckedAt?: string; // ISO
    comment: string;
    /** Registre du semis de l'inventaire initial : `slot:<seedKey>` = emplacement
     *  déjà semé (jamais recréé s'il a été supprimé depuis), `fix:<id>` =
     *  correction d'inventaire déjà appliquée. Absent = module jamais traité
     *  par le semis versionné (base antérieure). */
    seedMarkers?: string[];
    /** Confirmation MÉTIER EXPLICITE que l'inventaire des plans de la station est
     *  exhaustif (indépendante des constats et de `lastCheckedAt`). Absent =
     *  inventaire partiel : l'absence d'un modèle en base ne prouve jamais son
     *  absence physique. Jamais posée automatiquement (ni migration, ni semis,
     *  ni import d'une ancienne sauvegarde). */
    inventoryConfirmedAt?: string; // ISO
    inventoryNote?: string;
    /** Confirmations successivement levées (ajout/retrait d'un exemplaire,
     *  réouverture manuelle, réinitialisation) — jamais effacé. */
    inventoryHistory?: PlanQuartierInventoryReopening[];
}

export interface PlanQuartierInventoryReopening {
    confirmedAt: string;  // ISO — confirmation levée
    reopenedAt: string;   // ISO
    reason: 'occurrence-added' | 'occurrence-removed' | 'manual' | 'reset';
    note?: string;
}

// =================================================================
// MODULES & ROOT STRUCTURE
// =================================================================

export interface ModeData {
    id: string;
    name: string;
    type: TransportMode;
    line: MetroLine | 'TRAM' | 'TELEO' | 'AEROPORT';
    stations: Station[];
}

export interface AuditModule {
    id: string;
    type: AuditModuleType;
    name: string;
    data: ModeData | Pr | EcaData | PMRFloorAdhesiveData | CognitivePictogramData | PlanQuartierData;
    isFuture?: boolean;
    line?: MetroLine | 'TRAM' | 'TELEO' | 'AEROPORT' | '';
}

export interface Lieu {
    id: string;
    name: string;
    modules: AuditModule[];
}

export interface AuditCategoryConfig {
    key: AuditCategory;
    label: string;
    shortLabel: string;
    predicate: (module: AuditModule) => boolean;
    colors: {
        primary: string;
        text: string;
        badgeBg: string;
        badgeText: string;
        hoverPrimary?: string;
    };
}

// =================================================================
// STATS-SPECIFIC TYPES
// =================================================================
export interface AdhesiveInventoryItem {
    id: string;
    auditType: string;
    repere: string;
    name: string;
    dimensions: string;
    material: string;
    quantity: number;
}

export interface MaintenanceItem {
  lieuName: string;
  moduleName: string;
  elementName: string;
  context: string;
  adhesiveName: string;
  status: string;
  category?: AuditCategory;
  auditType?: AuditModuleType;
  /** Photo du relevé terrain, si l'audit source en capture une (PMR sol,
   *  Équipements Station) — absente sinon (ex. Pictogrammes cognitifs,
   *  DAT/PR/ECA, qui ne capturent pas de photo). */
  photo_base64?: string | null;
  photo_rotation?: number;
  /** Code station (Pictogrammes cognitifs) : affichage du visuel du
   *  pictogramme dans la liste — information seule, aucun calcul. */
  stationCode?: string;
}

// =================================================================
// HISTORY TYPES
// =================================================================
export interface HistoryEntry {
    id?: number; // Auto-incremented by Dexie
    date: string; // ISO Date
    title: string;
    type: 'GLOBAL' | 'CATEGORY' | 'MODULE_TYPE' | 'SINGLE_AUDIT';
    score: number; // Percentage 0-100
    details: string; // JSON stringified data (lightweight, no photos)
    categoryKey?: string; // For filtering
}

// =================================================================
// JOURNAL D'ÉVÉNEMENTS (Lot 3) — trace chronologique et lisible des
// opérations métier importantes. Volontairement distinct de HistoryEntry
// ci-dessus : HistoryEntry est un INSTANTANÉ COMPLET (details = arbre de
// données) pris uniquement aux réinitialisations ; AppEvent est un
// événement LÉGER (résumé + quelques métadonnées, jamais de copie de
// données métier), couvrant un périmètre plus large (import/export,
// ajout/suppression d'éléments d'audit, arbitrage du référentiel,
// migrations, échecs de persistance). Les deux mécanismes coexistent
// dans l'onglet Archives, chacun répondant à une question différente :
// « à quoi ressemblaient les données ? » (HistoryEntry) vs.
// « que s'est-il passé, et quand ? » (AppEvent).
// =================================================================
export type AppEventType =
    | 'RESET_GLOBAL' | 'RESET_CATEGORY' | 'RESET_MODULE_TYPE' | 'RESET_AUDIT'
    | 'IMPORT' | 'EXPORT'
    | 'AUDIT_ITEM_ADDED' | 'AUDIT_ITEM_REMOVED' | 'AUDIT_ITEM_UPDATED'
    | 'REFERENCE_ARBITRAGE'
    | 'DATA_MIGRATION'
    | 'PERSISTENCE_ERROR';

export interface AppEvent {
    id?: number; // Auto-incremented by Dexie
    date: string; // ISO Date
    type: AppEventType;
    /** Catégorie de l'entité concernée (ex. 'lieu', 'reference', 'dat', 'eca',
     *  'pictogram', 'category', 'moduleType') — texte libre, pas une liste
     *  fermée : ce journal ne doit pas être un nouveau point de couplage
     *  rigide à chaque type d'audit existant ou futur. */
    entityType?: string;
    /** Identifiant de l'entité si disponible (id du lieu, id de la référence...). */
    entityId?: string;
    /** Libellé lisible de l'entité (nom du lieu, nom de la référence...). */
    entityLabel?: string;
    /** Résumé prêt à afficher tel quel — la phrase que l'UI montre. */
    summary: string;
    /** Métadonnées légères optionnelles (ex. { count: 12 }) — jamais une
     *  copie de données métier. */
    metadata?: Record<string, string | number | boolean>;
}

// =================================================================
// RÉFÉRENTIEL SIGNALÉTIQUE (signageReferences) — spécification commit 1
// -----------------------------------------------------------------
// Règle absolue : ce modèle décrit l'objet tel que l'agent terrain
// l'identifie — jamais son processus de fabrication (pas d'impression,
// de finition, de colle, de recto-verso, de prix, ni de ligne BPU
// structurante). Les détails fournisseur passent par ExternalDocumentRef.
// L'arbre d'audit Lieu → Module → Équipement → adhesives{} reste la
// source de vérité des statuts terrain ; ce référentiel n'en stocke aucun.
// =================================================================

/** Liste fermée assumée : vocabulaire structurel stable.
 *  'vitrophanie' = support signalétique destiné à une pose sur vitrage.
 *  'plastifie' = feuille plastifiée (Plans de quartier notamment).
 *  'autre' = support physique réellement rencontré mais non catégorisable
 *  dans les autres valeurs (ex. affichage digital intégré). */
export type SignageSupport = 'adhesif' | 'dibond' | 'pvc' | 'vitrophanie' | 'plastifie' | 'autre';

/** width/height individuellement optionnelles (lettrage, découpe,
 *  largeur variable — cf. BPU PICTO ligne 40). */
export interface SignageDimensions {
    width?: number;
    height?: number;
    unit: 'cm' | 'mm';
}

/** Règle d'implantation (liste blanche, sans moteur de règles).
 *  equipmentTypes absent = tous les équipements de la famille.
 *  Les dérogations locales passent par equipment.adhesiveIds (inchangé). */
export type SignageScope =
    | { auditType: 'DAT' }
    | { auditType: 'PR'; equipmentTypes?: EquipmentType[] }
    | { auditType: 'ECA'; equipmentTypes?: EcaEquipmentType[] }
    | { auditType: 'PDQ' };

/** Localisation recommandée + consignes. `zone` est un texte court
 *  administrable (suggestions issues des valeurs existantes), pas une
 *  liste fermée. Aucun ordre de pose : fiche de référence, pas un workflow. */
export interface SignagePlacement {
    zone?: string;
    position?: string;
    alignmentMark?: string;
    installationGuidance?: string;
}

/** Référence documentaire externe (BPU, fichier imprimeur, annexe marché).
 *  Texte uniquement — les fichiers réels restent hors application (R5).
 *  `provider` est libre : PICTO n'est qu'une valeur possible. */
export interface ExternalDocumentRef {
    provider: string;
    fileReference: string;
    docVersion?: string;
    forVersion?: number;
    note?: string;
}

/** Qualification du référentiel (arbitrage catalogue, lu sur la fiche de
 *  chaque référence concernée — pas d'écran dédié) — SOUS-OBJET UNIQUE,
 *  jamais de champs plats éparpillés.
 *  Portée volontairement restreinte au CATALOGUE (la fiche référence
 *  elle-même est-elle correcte/complète ?) — ne concerne jamais un
 *  constat terrain : un item absent/dégradé/non conforme est une
 *  anomalie (section Analyse des anomalies), traitée automatiquement,
 *  sans décision humaine. « to_replace » a donc été retiré de cet ensemble :
 *  le remplacement est une conséquence opérationnelle d'une anomalie,
 *  jamais une qualification de catalogue.
 *  Enregistre la décision humaine — ne l'applique jamais automatiquement :
 *  « remove » ne supprime rien (R1), l'application effective
 *  (désactivation, changement de version...) reste un acte d'administration. */
export type ArbitrageStatus = 'keep' | 'remove' | 'to_document';

export interface ArbitrageHistoryEntry {
    status: ArbitrageStatus;
    reason?: string;
    date: string;   // ISO
    author?: string;
}

export interface ArbitrageState {
    status: ArbitrageStatus;
    reason?: string;
    createdAt?: string;  // ISO — première décision
    updatedAt?: string;  // ISO — dernière modification
    history?: ArbitrageHistoryEntry[]; // décisions remplacées — jamais effacées
}

/** Snapshot d'une version physique antérieure (R2 : le versioning ne
 *  concerne que l'objet posé — jamais le marché, le prix ou le prestataire). */
export interface SignageReferenceVersion {
    version: number;
    /** Nom au moment de cette version — Lot 2a : un renommage fait aussi
     *  partie de « ce qui était posé », pas seulement le support/dimensions. */
    name?: string;
    support: SignageSupport;
    material?: string;
    dimensions?: SignageDimensions;
    /** Pose recommandée au moment de cette version — Lot 2a. */
    placement?: SignagePlacement;
    /** Description d'origine (texte libre) au moment de cette version — Lot 2a. */
    legacyDescription?: string;
    label?: string;
    effectiveTo: string; // ISO date de fin de validité
    changeReason?: string;
}

export interface SignageReference {
    // --- Identité — immuable (R1 : jamais de renommage d'id, fusion ou suppression) ---
    id: string;   // ids historiques conservés : ad1, adbe1, eca-11...
    code?: string; // future nomenclature Tisséo (colonne « Référence Tisseo » du BPU)
    name: string;

    // --- Implantation ---
    /** R11 : dérivé de scope.auditType (dénormalisé pour index Dexie).
     *  Jamais édité indépendamment du scope. */
    auditType: 'DAT' | 'PR' | 'ECA' | 'PDQ';
    scope: SignageScope;

    // --- Caractéristiques physiques ACTIVES (à plat — la lecture courante ne
    //     résout jamais un tableau de versions) ---
    version: number; // défaut 1
    support: SignageSupport;
    material?: string; // libellé matière administrable (absorbe les vocabulaires prestataires)
    dimensions?: SignageDimensions;
    placement: SignagePlacement;

    // --- Historique physique ---
    previousVersions?: SignageReferenceVersion[];

    // --- Documentation externe (texte uniquement, jamais de fichier) ---
    externalDocuments?: ExternalDocumentRef[];

    // --- Liens et drapeaux ---
    sameAs?: string[];   // équivalences métier (même article posé sur d'autres équipements), affichées sur la fiche — chaque référence garde son propre comptage, jamais de fusion
    pairedWith?: string; // association physique (ex. recto/verso adca12/adca13)
    isDisabled?: boolean;
    /** Arbitrage métier — sous-objet unique (statut, motif, historique). */
    arbitrage?: ArbitrageState;
    legacyDescription?: string; // texte d'origine intégral — filet de sécurité
}
