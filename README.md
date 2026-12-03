# AuditRef Tisséo (`auditref-tisseo`)

> Dépôt de l'instance **Tisséo** d'AuditRef — volontairement spécifique au réseau Tisséo,
> laboratoire réel du futur moteur générique (dépôt séparé `auditref`).
> Voir [`docs/MULTI_AGENT.md`](docs/MULTI_AGENT.md) pour l'échange multi-agents.

**AuditRef** est une application web **offline-first** dédiée à l'audit, au contrôle et au suivi du patrimoine de signalétique et d'équipements sur le réseau de transport.

L'application permet de réaliser des relevés directement sur le terrain, sans dépendre d'une connexion réseau, puis de consulter, analyser, exporter et maintenir les données collectées.

> **AuditRef = auditer sur le terrain → conserver localement → analyser → exploiter les données**

---

## Fonctionnalités

### 📝 Audits terrain

AuditRef permet de réaliser des audits directement depuis un smartphone, une tablette ou un ordinateur.

Les données saisies sont conservées localement afin de permettre une utilisation fiable sur le terrain, y compris lorsque le réseau est indisponible.

Les audits prennent notamment en charge :

* DAT
* ECA
* P+R
* PMR au sol
* pictogrammes cognitifs
* signalétique
* plans de quartier

Les statuts et observations peuvent être enregistrés au niveau des équipements et de leurs références.

---

## 📚 Référentiel

Le référentiel centralise les références et caractéristiques du patrimoine :

* référence ;
* famille ;
* support ;
* dimensions ;
* désignation ;
* règles d'utilisation ;
* quantités implantées ;
* stations concernées ;
* lignes concernées.

Le référentiel constitue la source de vérité utilisée par les différents modules de l'application.

### Implantations

La vue **Implantations** permet de retrouver les occurrences physiques des références présentes sur le réseau.

Une référence peut être suivie jusqu'à son implantation :

**Ligne → Station → Accès / liaison → Équipement → Référence → Emplacement**

Cette granularité permet notamment d'identifier précisément les éléments à contrôler ou à remplacer.

---

## 🔎 Recherche et analyse du patrimoine

AuditRef permet de sélectionner une ou plusieurs références afin de consulter leurs implantations.

Cette approche permet par exemple de rechercher :

* toutes les occurrences d'une référence ;
* plusieurs références d'une même famille ;
* les implantations d'une référence sur une ligne ;
* les occurrences présentes dans certaines stations ;
* les équipements nécessitant une intervention terrain.

Les regroupements sont réalisés à partir des données réelles du réseau et ne reposent pas sur une duplication des données métier.

---

## 🧮 Nomenclature et quantités

Les quantités sont calculées à partir des occurrences réellement présentes dans le réseau.

Une référence catalogue reste unique même lorsqu'elle possède plusieurs occurrences physiques dans un même équipement.

### Exemple : adhésif cible ECA

La référence :

`eca-1`

correspond à :

**Repère 1 — Adhésif valideur-billetterie-métro-cible — 59 × 59 mm**

Pour les ECA :

* entrée standard → 1 occurrence ;
* entrée PMR → 2 occurrences ;

  * zone de validation haute (ZH) ;
  * zone de validation basse (ZB) ;
* sortie ECA → aucune occurrence.

Les zones ZH et ZB correspondent donc à deux implantations physiques distinctes d'une même référence catalogue.

La nomenclature regroupe néanmoins ces occurrences sous la référence unique `eca-1`.

---

## 📤 Import / Export

AuditRef dispose de mécanismes d'import et d'export permettant notamment :

* la sauvegarde des données ;
* la restauration ;
* l'échange de référentiels ;
* l'exploitation des données hors de l'application ;
* l'export de données pour des opérations terrain ou de production.

### Relevés multi-agents

Plusieurs agents peuvent auditer hors connexion puis exporter leurs relevés (JSON `auditref.exchange`).
Un appareil de consolidation importe N fichiers : le constat le plus récent devient l'état courant,
l'historique (qui, quand, quel référentiel, quel résultat) est conservé, les doublons sont ignorés.
Format et règles : [`docs/MULTI_AGENT.md`](docs/MULTI_AGENT.md).

Les exports peuvent notamment être structurés par ligne et par implantation afin d'être directement exploitables par des équipes opérationnelles ou des prestataires.

---

## 💾 Architecture offline-first

L'application est conçue pour fonctionner **sans connexion réseau pendant les opérations terrain**.

Les données sont stockées localement dans le navigateur à l'aide d'**IndexedDB**, avec **Dexie** comme couche d'accès.

Principes :

* aucune connexion permanente nécessaire pour réaliser un audit ;
* persistance locale des données ;
* fonctionnement hors ligne ;
* export des données ;
* import/restauration ;
* séparation entre données de terrain et référentiel.

L'absence de réseau ne doit donc pas empêcher la réalisation d'un relevé.

---

## 🏗️ Architecture

Application monopage, 100 % locale (aucun serveur applicatif) :

* **React 19** + **TypeScript** (strict), bundlée par **Vite** ;
* **Zustand** pour l'état applicatif (`store.ts`) ;
* **IndexedDB** via **Dexie** (`db.ts`, schéma cumulatif jusqu'à la version 27, migrations additives uniquement) ;
* **vite-plugin-pwa** / **Workbox** pour le fonctionnement hors connexion ;
* **Vitest** (+ `fake-indexeddb`) pour les tests unitaires, **Playwright** (Chromium) pour les scénarios navigateur.

### Flux des données

```text
Écrans (components/) ──► actions du store (store.ts)
                             │  file d'écriture unique : une écriture Dexie à la fois,
                             │  affichage immédiat, retour au contenu enregistré si l'écriture échoue
                             ▼
                        IndexedDB « TisseoAuditDB » (db.ts)
                             lieux · signageReferences · history · events · photos · observations
```

* Toute écriture terrain passe par la file du store (`_updateLieuById`) : seule la station
  modifiée est réécrite, dans l'ordre des saisies ; les opérations réseau (import, restauration,
  réinitialisations, consolidation) s'y exécutent en exclusivité.
* Le cockpit calcule ses indicateurs à partir d'une source unique : `utils/cockpit/patrimoineIndex.ts`.
* Les périmètres d'exploitation et de saisie sont définis dans `utils/moduleScope.ts`.

### Principales zones du projet

```text
.
├── components/              # Écrans et composants (AppRouter : aiguillage des 7 types d'audit)
│   └── cockpit/             # Cockpit : synthèse, référentiel, anomalies, historique
├── data/                    # Référentiel réseau, catalogue, inventaires initiaux
├── docs/                    # Documentation (échange multi-agents…)
├── hooks/                   # Hooks métier et UI
├── public/                  # Ressources statiques (pictogrammes, visuels, icônes PWA)
├── scripts/                 # Scénarios navigateur (PWA, photos, sûreté des données)
├── tests/                   # Tests unitaires
├── utils/                   # Logique métier
│   ├── lieuxMigrations.ts   # Migrations et opérations structurelles sur les lieux
│   ├── storeBackups.ts      # Sauvegarde et archive avant opération destructive
│   ├── backups.ts           # Base de sauvegardes automatiques TisseoAuditBackups
│   ├── archivePaging.ts     # Lecture paginée des archives et du journal
│   ├── exchange/            # Format auditref.exchange et consolidation multi-agents
│   └── photos/              # Export des photos (originaux et copies annotées)
├── App.tsx                  # Application principale
├── db.ts                    # Base locale (Dexie)
├── store.ts                 # État applicatif et file d'écriture
├── types.ts                 # Types TypeScript
└── vite.config.ts           # Build, PWA et découpage des fichiers
```

---

## 🧱 Principes de conception

### Une source de vérité

Les calculs de quantités, de références et d'implantations doivent autant que possible s'appuyer sur les mêmes données métier.

L'interface ne doit pas maintenir de copies statiques des informations du patrimoine.

### Occurrence physique ≠ référence catalogue

Une référence catalogue peut correspondre à plusieurs occurrences physiques.

Exemple :

```text
Référence catalogue
└── eca-1
    ├── occurrence @ZH
    └── occurrence @ZB
```

Cela permet de conserver :

* une référence unique dans le catalogue ;
* plusieurs emplacements physiques ;
* des statuts indépendants lors d'un audit ;
* une quantité correcte dans la nomenclature.

### Compatibilité des données

Les évolutions du modèle doivent préserver autant que possible la lecture des audits existants.

Les corrections de structure ne doivent pas entraîner de migration destructive sans nécessité.

---

## 🧪 Tests

Le projet utilise **Vitest** pour les tests automatisés.

Les tests couvrent notamment :

* les règles métier ;
* la construction des données ;
* les calculs de quantités ;
* les occurrences d'implantation ;
* les audits ;
* les imports/exports ;
* les cas particuliers ECA ;
* la compatibilité avec les données existantes.

Commandes :

```bash
npm test               # tests unitaires (Vitest)
npx tsc --noEmit       # vérification des types (équivalent : npm run lint)
npm run build          # build de production + service worker
npm run test:pwa       # navigateur réel : précache, hors connexion, mise à jour, retour arrière
npm run test:photos    # navigateur réel : prise de vue, originaux, copies annotées, export
npm run test:data      # navigateur réel : sûreté des données (écritures, sauvegardes, restauration)
```

Les scénarios `test:*` construisent l'application et la pilotent dans Chromium (Playwright),
dans des profils navigateur isolés.

Tests, types et build doivent rester propres avant intégration.

---

## 🚀 Installation

Cloner le dépôt puis installer les dépendances :

```bash
git clone https://github.com/FloAFDEV/Audit_DAT.git
cd Audit_DAT
npm install
```

Lancer l'application en développement :

```bash
npm run dev
```

L'application est ensuite accessible depuis l'URL indiquée par Vite.

---

## 📱 PWA et utilisation terrain

AuditRef est une **Progressive Web App** installable (smartphone, tablette, ordinateur).

### Hors connexion

* À la première visite en ligne, le service worker **précache tout le build** (y compris les écrans
  chargés à la demande et l'export Excel) ainsi que `public/` (pictogrammes, visuels de référence,
  icônes). L'installation est atomique : si une ressource manque, le service worker ne s'active pas
  et l'application l'indique (« Pas prêt pour une utilisation hors connexion »).
* Une fois installée, l'application et ses sept types d'audit fonctionnent sans réseau.
* Le service worker ne touche qu'au Cache Storage : il ne lit, n'écrit ni ne supprime jamais IndexedDB.
* Le navigateur est invité à rendre le stockage persistant (`navigator.storage.persist`) à la prise de vue.

### Mise à jour après confirmation

* Une nouvelle version n'est **jamais** appliquée automatiquement (`registerType: 'prompt'`,
  pas de `skipWaiting`) : un bandeau propose la mise à jour.
* À la confirmation : les saisies en cours sont enregistrées, une **sauvegarde de sécurité** relue
  est créée, puis la nouvelle version est activée. Si la sauvegarde ne peut pas être vérifiée,
  la mise à jour s'interrompt : l'agent choisit d'annuler ou de mettre à jour sans sauvegarde locale.
* Retour arrière possible : un build avec `PWA_SELF_DESTROY=1` publie un service worker qui se
  désinstalle et vide ses propres caches (jamais IndexedDB).

### Photos

* **Original** : chaque prise de vue est conservée octet pour octet dans la table `photos`
  (type, taille, nom, empreinte SHA-256, rattachement station / module / élément, date de prise de vue).
  Il reste sur l'appareil qui a pris la photo.
* **Copie annotée** : l'audit affiche une copie redimensionnée portant le bandeau
  « Station · Accès · date », générée depuis l'original ; c'est elle qui voyage dans la sauvegarde JSON.
* Aucune photo n'est effacée physiquement : remplacer, supprimer ou réinitialiser change son statut.
* Les photos (originaux et copies annotées) s'exportent en archive `.zip` depuis le tableau de bord.

---

## 🔐 Données

AuditRef fonctionne avec une base locale dans le navigateur.

Les données d'audit ne nécessitent pas de serveur distant pour être saisies et conservées pendant une session terrain.

Les mécanismes d'import/export permettent de maîtriser les échanges de données et de réaliser des sauvegardes.

### Sauvegardes automatiques

* Avant chaque import, restauration, réinitialisation ou mise à jour de l'application, une copie
  complète (relevés + référentiel) est écrite dans une **base IndexedDB distincte**,
  `TisseoAuditBackups`, puis relue : la sauvegarde n'existe que si la relecture est identique.
* Cette base survit à une réinitialisation forcée de la base d'audit et reste lisible quand celle-ci
  ne se charge plus (l'écran d'erreur propose « Restaurer une sauvegarde »).
* Rotation bornée (10 sauvegardes, volume plafonné) qui ne supprime jamais la plus récente ni celle
  en cours de restauration.
* Les réinitialisations créent aussi une **archive** consultable (Cockpit → Historique), sans photos ;
  archives et journal d'événements s'affichent par pages, sans purge automatique.

**Une sauvegarde/export régulier reste recommandé lors d'une utilisation opérationnelle.**

---

## 📖 Documentation

La documentation complémentaire est disponible dans :

```text
docs/
```

Notamment :

* identité et présentation du produit ;
* documentation fonctionnelle ;
* historique ou documentation spécifique aux modules.

---

## 🎯 Philosophie du projet

AuditRef est conçu autour de quelques principes simples :

**Terrain d'abord**

L'application doit rester utilisable dans les conditions réelles d'un audit.

**Offline-first**

Une mauvaise couverture réseau ne doit pas empêcher un agent de travailler.

**Données exploitables**

Un audit ne doit pas seulement produire une liste de constats : les données doivent pouvoir être analysées, regroupées et exportées.

**Granularité physique**

Une référence doit pouvoir être retrouvée jusqu'à son implantation réelle lorsque cette information est disponible.

**Pas de duplication inutile**

Les fonctionnalités de consultation et d'export doivent exploiter les données métier existantes plutôt que recréer des référentiels parallèles.

**Évolution maîtrisée**

Les évolutions du modèle doivent préserver les données existantes et éviter les changements non nécessaires.

---

## 🛠️ État du projet

AuditRef est un projet en évolution continue.

Les fonctionnalités sont ajoutées progressivement à partir des besoins réels rencontrés lors des opérations d'audit et de suivi du patrimoine.

Le dépôt contient notamment les modules DAT, ECA, P+R, PMR, pictogrammes cognitifs, signalétique et plans de quartier.

---

## 📄 Licence

Projet propriétaire.

Les conditions d'utilisation, de redistribution et d'exploitation sont définies par le propriétaire du projet.
