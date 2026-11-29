# À faire

Limites connues et pistes d'amélioration, à reprendre plus tard.

## Améliorations prévues

### En cours (demandé, pas terminé)
- [ ] **Base alimentée par un planificateur : interface.** L’API est faite (`api/src/services/databaseFeedService.ts`, `PUT /api/documents/:id/source`, `POST /api/documents/:id/sync`, synchro à chaque exécution). Il manque dans `DatabaseEditor` un bouton « Alimenter depuis un planificateur » (choix du planificateur, bandeau « dernière mise à jour », Synchroniser / Délier) et un outil pour l’assistant.
- [ ] **Pagination automatique du scraping** : suivre « page suivante » jusqu’à N pages (réglage du planificateur ou du scraper, sélecteur du lien suivant, garde réseau à chaque page).
- [ ] **Ajout rapide de tâche** : raccourci PWA « Ajouter une tâche » (manifest `shortcuts`), page `/quick-add` minimale (liste cible, échéance), raccourci clavier global.

### Autres pistes
- [ ] Sauvegardes automatiques et test de restauration ; authentification à deux facteurs ; journal d’audit ; export complet de l’espace en .zip.
- [ ] Blocs synchronisés, colonnes côte à côte, équations (KaTeX) et diagrammes Mermaid, verrouillage d’une page.
- [ ] Formulaire public qui ajoute une ligne à une base.
- [ ] Proxy d’images, scraping connecté (identifiants chiffrés), détection des scrapers cassés, webhook entrant pour lancer un planificateur.
- [ ] Réponses de l’assistant avec sources, mémoire de l’assistant, mode vocal, résumé hebdomadaire.
- [ ] Partager vers Tritou (Web Share Target), flux iCal des échéances, création de note par e-mail.
- [ ] Observabilité (temps des requêtes, files BullMQ), découper `AiChat.tsx` et `ScraperPage.tsx`.

### To-do
- [ ] **Tâches récurrentes** (chaque lundi, chaque mois) : recréer la tâche cochée avec l’échéance suivante.
- [ ] **Saisie rapide en langage naturel** : « appeler le garage demain 18h !haute » remplit échéance et priorité.
- [ ] **Cases des pages texte dans « Aujourd’hui »** (`- [ ]` avec une date), pas seulement les pages to-do.
- [ ] **Vues Kanban (À faire / En cours / Fait) et calendrier** des listes et des bases de données.

### Tableur
- [ ] Plusieurs feuilles par tableur, cellules figées, tri d’une plage.
- [ ] Mise en forme des cellules : gras, couleurs, format nombre / monnaie / date.
- [ ] Graphique depuis une plage (réutiliser `HistoryChart`).
- [ ] Grille plus grande que A1–Z50, ou extensible.

### Bases de données
- [ ] Relations entre bases, colonnes calculées (formules) et vues enregistrées multiples (une par filtre).
- [ ] Une ligne qui s’ouvre comme une page (contenu libre sous les propriétés).

### Général
- [ ] **Partage d’une page avec une personne précise** (lecture ou édition), pas seulement public / privé.
- [ ] **Notifications push** via la PWA (rappels et alertes même l’app fermée ; Web Push + VAPID).
- [ ] **Mode hors ligne réel** : lire les pages déjà ouvertes sans réseau (cache des réponses de l’API dans le service worker ou IndexedDB).
- [ ] **Raccourcis clavier globaux** et un panneau `?` qui les liste.

## Limites des fonctionnalités récentes

- [ ] **Recherche par le sens** : les vecteurs sont comparés en mémoire dans l’API (pas d’index vectoriel : PostgreSQL sans pgvector). Au-delà de quelques dizaines de milliers de passages, passer à pgvector. L’indexation (coût OpenRouter faible) n’est pas comptée dans les budgets des utilisateurs.
- [ ] **Commentaires** : un fil retrouve son passage par le texte (première occurrence). Un passage répété ou réécrit perd son surlignage (le fil l’indique). Ancrage plus solide : marque dans le Markdown, ou position relative Yjs.
- [ ] **Annuler une réponse de l’assistant** ne couvre que les pages (créées, modifiées, mises à la corbeille), pas les scrapers, planificateurs, alertes ni dossiers ; un déplacement de page n’est pas annulé.
- [ ] **Création de scraper avec l’assistant** : non testée de bout en bout avec un vrai modèle (l’outil `inspect_page` l’est, sur une page réelle).
- [ ] **Canaux de notification** : Slack et ntfy pourraient s’ajouter facilement (même modèle que Discord / webhook).

## Blocs planificateur dans les pages (`::scheduler[id]::`)

- [ ] **Images scrapées chargées depuis les sites d'origine.**
  `SchedulerDisplayRenderer` affiche les images avec leur URL d'origine (`referrerPolicy="no-referrer"`, chargement différé) : le navigateur du lecteur contacte ces sites, et une image protégée contre le hotlinking reste vide.
  Piste : un proxy d'images dans l'API (mise en cache, taille et type limités, mêmes règles réseau que `api/src/scraping/networkGuard.ts`), ou une copie des images par le worker au moment du scrape.

## Édition en temps réel

- [ ] **Une seule instance de l'API.** Les salles d'édition en direct (`api/src/collab/collabServer.ts`) vivent dans le processus : avec plusieurs instances, deux personnes sur la même page peuvent tomber sur des salles différentes. Il faudrait alors un relais Redis (y-redis) ou des sessions « collantes ».
- [ ] **Proxy inverse.** Le proxy devant l'API doit laisser passer les WebSocket (`Upgrade` sur `/api/collab/`). Sinon l'éditeur repasse au mode classique après 4 s : il reste utilisable, mais sans le direct.
- [ ] **Hors ligne prolongé.** Les modifications faites pendant une coupure sont fusionnées au retour. Mais si la page a été modifiée ailleurs entre-temps (assistant, autre onglet sans le direct), la salle redémarre depuis la version enregistrée.

## Technique et qualité

- [ ] **Tests de bout en bout dans la CI** (Playwright) : éditeur de texte, listes de tâches, assistant, blocs planificateur. Les vérifications d'interface sont aujourd'hui faites à la main.
- [ ] **Sauvegardes automatiques** de PostgreSQL et du dossier d'images (`IMAGE_STORAGE_PATH`), avec un test de restauration.
- [ ] **Suivi des erreurs** de l'API et du worker (Sentry ou logs structurés en JSON).
- [ ] **Limiteurs de tentatives dans Redis** (`api/src/utils/failureLimiter.ts`) : en mémoire, ils sont remis à zéro au redémarrage et ne sont pas partagés entre plusieurs instances de l'API.
- [ ] **Harmoniser le schéma Prisma** : `DESACTIVATE` / `DISABLE`, `created_at` à côté de `authorId`, `InstanceScrapes` en majuscule (migration de renommage à prévoir).
- [ ] **Ménage signalé par Knip** : `@testing-library/user-event` inutilisé, export `scraperCompletionSource` inutilisé, `api/vitest.integration.config.mts` vu comme inutilisé.
- [ ] **Découper les gros fichiers** : `app/src/ScraperPage.tsx`, `app/src/components/AiChat.tsx`.
