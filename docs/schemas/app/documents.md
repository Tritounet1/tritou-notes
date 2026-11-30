# Édition et affichage des documents

## Choix de l’éditeur

```mermaid
flowchart TD
    Page["DocumentPage : chargement par identifiant"] --> Type{"Document.type"}
    Type -->|TEXT| Editor["TextDocumentEditor (TipTap) : Markdown ⇄ document"]
    Type -->|EXCEL| Sheet["SpreadsheetEditor"]
    Type -->|TODO| Todo["TodoEditor"]
    Editor --> Embeds["embedBlock : ::scheduler / ::page / ::link / ::image"]
    Embeds --> Images["ImageBlock : largeur et légende"]
    Embeds --> Links["WebLinkBlock : URL, embed ou aperçu"]
    Embeds --> SubPage["SubPageBlock"]
    Embeds --> Scheduler["SchedulerBlock"]
    Scheduler --> Preview["GET /api/documents/:id/schedulers/:schedulerId"]
    Preview --> Display["SchedulerDisplayRenderer : affichage du planificateur, sinon template du scraper, sinon deviné"]
    Editor --> Code["codeFence : CodeBlock (CodeMirror)"]
    Editor --> Save["Sauvegarde via API (Markdown)"]
    Sheet --> Save
    Todo --> Save
```

Les trois formats sont stockés dans le champ `Document.text`. Un bloc planificateur lit ses données via la page qui l’affiche (`GET /api/documents/:id/schedulers/:schedulerId`) : tout lecteur de la page les voit, y compris sans compte sur une page publique, à condition que la page contienne bien `::scheduler[id]::` ; ni les réglages du planificateur ni le détail des erreurs ne sont exposés aux lecteurs non connectés. La mise en page `chart` trace l’évolution d’un champ numérique (une courbe par élément, 8 au plus, infobulle et vue tableau) et le bloc `trend` ajoute une mini-courbe avec la variation dans les cartes : l’API joint alors à chaque URL les valeurs de ce champ aux 90 derniers relevés (`InstanceScrapeHistory`, daté du moment du scrape). Les pages texte restent en Markdown (GFM) : l’assistant, le serveur MCP, la recherche et l’historique le lisent directement.

## Éditeur des pages texte

`app/src/editor/` contient un éditeur WYSIWYG basé sur TipTap (ProseMirror) : le texte s’affiche mis en forme pendant la frappe, sans bascule entre Markdown brut et rendu. `markdownNodes.ts` définit le schéma et sa correspondance Markdown (`@tiptap/markdown`) : titres, listes, listes de tâches, citations, séparateurs, tableaux, images Markdown, liens, gras / italique / barré / code. Les blocs de l’app sont des nœuds atomiques (`embedBlock`, `codeFence`) affichés avec les composants existants (`nodeViews.tsx`) ; une ligne `::scheduler[id]::`, `::page[id]::`, `::link[…]::` ou `::image[…]::` est conservée telle quelle, un marqueur au milieu d’une ligne reste du texte.

- Raccourcis Markdown pendant la frappe : `# ` à `### `, `- `, `1. `, `[] ` (case à cocher), `> `, `---`, ` ``` ` (bloc de code), `**gras**`, `*italique*`, `` `code` ``. Tab / Maj+Tab indentent les listes.
- Taper `@` propose les pages : la mention est un lien Markdown `[Titre](/document/id)`, affiché comme une puce et ouvert dans l’app (clic en lecture, ⌘/Ctrl+clic en édition). Chaque page liste en bas les pages qui la mentionnent (« Mentionnée dans », `backlinks` de `GET /api/documents/:id`).
- `/encadré` insère un encadré (alerte GitHub `> [!TIP]`, type changé en cliquant son icône) et `/section` une section repliable (`<details><summary>…</summary>…</details>`, état ouvert enregistré).
- Une poignée apparaît à gauche du bloc survolé : la glisser déplace le bloc, « + » ajoute une ligne dessous, un clic ouvre le menu du bloc (transformer en texte, titre, liste, liste de tâches ou citation ; dupliquer ; supprimer).
- Sélectionner du texte affiche une barre de mise en forme (gras, italique, barré, code, lien, titres, liste de tâches). ⌘/Ctrl+clic ouvre un lien pendant l’édition.
- Entrée dans le titre (ou ↓) passe au contenu ; Échap ou ⌘/Ctrl+Entrée dans un bloc de code reprend l’écriture en dessous.
- Coller ou déposer des images ouvre l’envoi d’images à cet endroit ; une URL collée sur une ligne vide devient un bloc lien.
- La page n’est enregistrée que sur une vraie modification : la normalisation du Markdown à l’ouverture (espacement, échappements) n’est écrite qu’à la première modification, et jamais pour un lecteur.

`&`, `<` et `>` restent lisibles dans le Markdown enregistré sauf quand ils formeraient une entité ou une balise HTML. Le HTML brut n’est pas conservé (il était déjà ignoré à l’affichage).

## Favoris et pages récentes

L’étoile de la barre d’une page l’ajoute aux favoris de l’utilisateur (table `DocumentFavorite`), affichés en tête de la barre latérale. Chaque ouverture d’une page par un utilisateur connecté met à jour `DocumentVisit` ; « Récemment ouverts » sur l’accueil montre ses dernières pages ouvertes (`GET /api/documents/shortcuts`, `PUT /api/documents/:id/favorite`).

## Graphe des pages

`/graph` (barre latérale, palette) dessine toutes les pages et leurs liens : sous-pages en trait plein, mentions (`[Titre](/document/id)`, `::page[id]::`) en pointillé (`GET /api/documents/graph`). La disposition est un petit algorithme de forces maison et déterministe (`utils/graphLayout.ts`), recadré dans la vue. La couleur d’un nœud suit le type de page et sa taille le nombre de liens. On peut glisser pour déplacer la vue, zoomer à la molette, survoler une page pour voir ses voisins et cliquer pour l’ouvrir. Une recherche entoure les pages qui correspondent, et des filtres règlent les types de liens et les pages isolées.

## Sommaire

`/sommaire` insère le bloc `::toc[]::` : la liste des titres (niveaux 1 à 3) de la page, tenue à jour pendant l’édition, chaque titre menant à sa place. Sur les grands écrans (2xl), une page texte d’au moins trois titres affiche aussi « Sur cette page » dans la marge droite, avec le titre en cours de lecture en gras, sauf quand un panneau latéral est ouvert. Les titres sont lus dans l’éditeur (`hooks/useHeadings.ts`, `components/PageOutline.tsx`). À l’export Markdown, le bloc devient une liste de liens vers les titres.

## Pièces jointes et extraction par l’IA

`/fichier`, ou un fichier qui n’est pas une image glissé dans la page, joint un fichier à la page (25 Mo au plus). Il est enregistré à côté des images de la page (`DocumentFile`, `IMAGE_STORAGE_PATH/<page>/files/<id>`) et inséré comme bloc `::file[<JSON>]::` : nom, taille, téléchargement. Un PDF, reconnu à ses premiers octets, s’ouvre en aperçu dans la page ; tout autre fichier est servi en téléchargement (`application/octet-stream`, en bac à sable), jamais affiché. Les droits sont ceux des images : page publique ou utilisateur connecté.

Sur un bloc image ou PDF, « ✨ Extraire avec l’IA » fait lire le fichier au modèle texte (qui doit accepter les images, et les PDF par OpenRouter). Il en écrit sous le bloc soit le texte en Markdown, soit la liste des tâches à faire (`POST /api/ai/extract`, `api/src/ai/extract.ts`, budget IA compté).

## Actions IA sur une sélection

Pour qui peut utiliser l’assistant, la barre de mise en forme propose « ✨ IA » sur le texte sélectionné : résumer, reformuler, raccourcir, corriger les fautes, ton professionnel, en faire une liste de tâches, expliquer, traduire. Le résultat s’affiche d’abord sous la sélection ; on peut alors remplacer la sélection, insérer sous le bloc ou copier. `POST /api/ai/transform` (`api/src/ai/transform.ts`) appelle le modèle texte de l’espace, avec la même limite de débit que l’assistant (`editor/AiSelection.tsx`).

## Commentaires

Sélectionner un passage d’une page texte puis « Commenter » (barre de mise en forme) ouvre le panneau Commentaires avec ce passage cité. Un fil peut aussi porter sur toute la page. Les pages restent du Markdown pur : le fil garde le texte cité (`Comment.quote`), et l’éditeur le surligne à sa première occurrence (`editor/commentHighlights.ts`). Un clic sur le surlignage ouvre le fil ; si le passage a changé depuis, le fil l’indique. Dans le texte, `@nom` mentionne quelqu’un : les personnes mentionnées sont notifiées, et une réponse notifie aussi les participants du fil. Le lien de la notification (`/document/:id?comment=:fil`) ouvre le fil. Une réponse rouvre un fil résolu. Seul l’auteur modifie son commentaire ; l’auteur ou un administrateur le supprime. Routes `/api/comments` (liste par page, création, résolution, suppression, `/people` pour les mentions).

## Historique

Chaque modification garde une version du contenu précédent (regroupées par session de 10 minutes, 50 dernières conservées). La fenêtre Historique (`components/HistoryDialog.tsx`) compare par blocs (paragraphes, listes, tableaux) avec les mots modifiés surlignés. Les blocs retirés et ajoutés qui se ressemblent forment un seul bloc modifié (`utils/textDiff.ts`). Deux vues existent : « Ce que cette version a changé » et « Comparer avec la page actuelle ». Dans la seconde, un bloc disparu ou modifié peut être remis seul, à sa place, sur les pages texte. Une version entière peut aussi être restaurée, et l’état actuel devient alors lui-même une version. Les versions peuvent être nommées, et « Nommer l’état actuel » crée un point de repère ; les versions nommées ne sont jamais effacées (`DocumentHistory.name`, routes `/api/document-histories`). Listes et tableurs s’affichent comme du texte (tâches, cellules).

## Modèles et page du jour

Une page texte vide ou une liste vide propose « Partir d’un modèle » : compte-rendu de réunion, journal, projet, plan de la semaine, liste de départ. Les modèles sont définis côté API (`api/src/utils/pageTemplates.ts`, `GET /api/documents/templates`, `POST /api/documents/:id/template` qui refuse une page non vide). L’assistant peut aussi créer une page depuis un modèle (`create_page` avec `template`). « Page du jour » (page Aujourd’hui et palette ⌘K) ouvre la page datée du jour sous la page racine « Journal », en créant les deux au besoin avec le modèle journal (`POST /api/documents/daily`).

## Recherche

La palette (⌘K) cherche les titres dans la liste des pages, puis le contenu des pages via `GET /api/documents/search?q=` (`api/src/services/searchService.ts`) : texte Markdown sans la syntaxe des blocs, tâches et notes des listes, cellules des tableurs. Une correspondance qui ne porte que sur le JSON (clé, identifiant) est ignorée. Chaque résultat montre un extrait autour du mot trouvé, sans tenir compte des accents.

## Édition en temps réel

Les pages texte s’éditent à plusieurs en direct pour qui a le droit de les modifier. Chacun voit les curseurs nommés des autres et leurs avatars dans la barre de la page (« En direct »). L’éditeur se connecte en WebSocket à `/api/collab/:id` (`app/src/editor/collab.ts`, `app/src/hooks/useCollab.ts`), avec les extensions TipTap Collaboration et CollaborationCaret sur un document Yjs. Côté serveur, `api/src/collab/collabServer.ts` tient une salle par page ouverte. Il vérifie la session (cookie), l’origine, le droit `modifyDocument` et le type de page.

Les pages restent enregistrées en Markdown, que seul le navigateur sait produire. Le premier client d’une salle vide la remplit donc depuis le Markdown de la page (« seed »), et les autres attendent « ready » ; en attendant (quelques millisecondes), la page s’affiche en lecture seule. Après chaque modification locale, le client envoie le Markdown de la page. Le serveur l’enregistre lui-même (révision normale, regroupée par session, un enregistrement par changement) et annonce la nouvelle version. Les enregistrements HTTP de la page ne portent alors plus que le titre et la visibilité. Une révision faite ailleurs (assistant, historique, onglet sans le direct) réinitialise la salle (événement `revised` de `api/src/utils/documentEvents.ts`) : tout le monde recharge la page. Le client se reconnecte seul et fusionne les modifications faites hors ligne. S’il ne rejoint aucune salle en 4 s (WebSocket bloqué, refus), il repasse à l’enregistrement classique. Les salles vivent dans le processus de l’API, qui doit donc tourner en une seule instance (voir `TODO.md`).

## Export et import

Le bouton « Exporter » d’une page télécharge du Markdown pour les pages texte et to-do, ou du CSV pour les tableurs, et propose un PDF via l’impression du navigateur (feuille `@media print` qui n’imprime que la page). À l’export, les blocs de l’app deviennent des liens absolus (sous-pages, planificateurs, liens web) ou une note (images). « Importer » dans la barre latérale accepte des fichiers `.md`, `.csv` (qui deviennent des tableurs) ou un export Notion `.zip` au format « Markdown & CSV ». L’import recrée l’arborescence (sous-pages dans le dossier de leur page), réécrit les liens entre fichiers vers les nouvelles pages et envoie les images dans leur page. L’import se fait dans le navigateur avec les routes existantes (`app/src/components/ImportDialog.tsx`, `app/src/utils/importExport.ts`).

## Blocs de code

La commande `/code` (ou ` ``` ` en début de ligne) insère un bloc dédié, éditable avec CodeMirror. La barre d’outils en haut à droite propose un langage, la copie de tout le contenu et un menu de suppression. Le langage est enregistré dans la clôture Markdown, par exemple ` ```python `. La coloration est chargée à la demande ; les blocs sans langage restent en texte brut. Les lecteurs peuvent copier le code, mais ne peuvent pas le modifier. La clôture est allongée si le contenu contient lui-même une ligne de triples accents graves.

## Tableurs (pages EXCEL)

`components/SpreadsheetEditor.tsx` affiche une grille A1–Z50. Les formules (`utils/formulas.ts`) passent par un petit analyseur, jamais par `eval` : références et plages (`B2:B9`), arithmétique (`+ - * / % ^`), comparaisons (`= <> < > <= >=`), concaténation (`&`), chaînes entre guillemets et fonctions SUM, AVERAGE, COUNT, COUNTA, MIN, MAX, IF, AND, OR, NOT, ROUND, ABS, CONCAT (aussi SOMME, MOYENNE, NB, NBVAL, SI, ET, OU, NON, ARRONDI). Les arguments se séparent par `,` ou `;`, et les nombres saisis comme `1 200,5` sont reconnus. Les erreurs s’affichent comme dans un tableur (`#DIV/0!`, `#VALUE!`, `#NAME?`, `#REF!`, `#CIRCULAR!`). Les colonnes se redimensionnent par le bord de leur en-tête (double-clic : largeur par défaut), et les largeurs sont enregistrées sous la clé `_widths` du JSON de la page. « Importer un CSV » (virgule, point-virgule ou tabulation) et le collage de cellules copiées d’un autre tableur remplissent la grille à partir de la cellule sélectionnée.

## Bases de données (pages DATABASE)

`components/DatabaseEditor.tsx` affiche un tableau à colonnes typées : texte, nombre, date, sélection (choix colorés), case à cocher, lien. Le menu d’en-tête d’une colonne permet de la renommer, d’en changer le type, d’éditer ses choix, de trier ou de la supprimer, et « + » ajoute une colonne. Les filtres (toutes les conditions s’appliquent ; opérateurs selon le type) et le tri sont enregistrés avec la page ; la recherche rapide ne l’est pas. Une nouvelle ligne reprend les valeurs des filtres « est », pour rester visible. Le JSON enregistré est `{ columns: [{ id, name, type, options? }], rows: [{ id, cells: { [colonne]: valeur } }], view: { sort, filters } }` (`utils/database.ts`, `api/src/utils/database.ts`). « Alimenter depuis un planificateur » lie la base à un planificateur (`PUT /api/documents/:id/source`, `api/src/services/databaseFeedService.ts`). Chaque élément scrapé devient alors une ligne, retrouvée d’une exécution à l’autre par son lien ou son titre, et ses champs deviennent des colonnes typées, créées à la première apparition. Après chaque exécution, la file `app` met à jour les bases alimentées (version regroupée par session). Les colonnes ajoutées à la main ne sont jamais touchées ; un élément disparu garde sa ligne, avec « Présent » décoché et « Vu le » à sa dernière date. Un bandeau propose de synchroniser tout de suite ou de délier la base (les lignes restent). « Importer un CSV » ajoute les lignes d’un fichier. Les colonnes sont reconnues par leur nom, et une nouvelle colonne prend le type que ses valeurs permettent (`detectColumnType` : case à cocher, nombre — y compris « 1 200,5 € » —, date — « 01/12/2026 » lu au format français —, lien, sélection pour quelques valeurs répétées, sinon texte). Une base neuve sans ligne prend les colonnes du CSV. L’import de fichiers (barre latérale) transforme par défaut les CSV, dont les bases d’un export Notion, en bases de données. L’assistant le modifie avec `update_database` (colonnes et cellules par nom), la recherche lit les lignes, l’export donne un CSV et l’historique montre les lignes en texte.

## Listes de tâches (pages TODO)

`components/TodoEditor.tsx` se remplit au clavier : la ligne « Ajouter une tâche… » garde le focus après Entrée, et coller plusieurs lignes crée une tâche par ligne (puces et cases retirées). Dans une tâche : Entrée la coupe en deux au curseur, Entrée sur une tâche vide en sort, Retour arrière au début la fusionne avec la précédente, ↑/↓ passent d’une tâche à l’autre, Alt+↑/↓ la déplacent, ⌘/Ctrl+Entrée la coche, Maj+Entrée ajoute une note. Les tâches terminées sont regroupées dans une section repliable, avec un bouton pour les supprimer ; une tâche laissée vide disparaît. Tab fait d’une tâche une sous-tâche de celle du dessus (un niveau), Maj+Tab (ou Retour arrière au début, ou Entrée sur une sous-tâche vide) la remet au premier niveau ; cocher une tâche coche ses sous-tâches. Le bouton calendrier d’une tâche règle son échéance (date, heure facultative), sa priorité et un rappel. Le format reste une liste plate : `{ todos: [{ id, title, description, completed, createdAt, due?, priority?, parentId?, remind? }] }` (`due` : `AAAA-MM-JJ` ou `AAAA-MM-JJTHH:MM` dans le fuseau de l’espace, `priority` : `high` / `medium` / `low`), aussi lu et écrit par l’outil `update_todos`.

**Ajout rapide** : Alt+Maj+T (partout), « Ajouter une tâche » dans la palette ⌘K ou sur la page Aujourd’hui, la page `/quick-add` et le raccourci « Ajouter une tâche » de l’app installée ouvrent un formulaire d’une ligne (`components/QuickAddForm.tsx`). « demain », « après-demain », un jour (« lundi ») ou « 12/12 » donnent l’échéance, « ! » la priorité haute (`utils/quickTask.ts`). La tâche va à la liste choisie, retenue sur l’appareil (`POST /api/todos/:documentId`, `GET /api/todos/lists`). La page `/today` (« Aujourd’hui ») regroupe les tâches ouvertes de toutes les listes qui ont une échéance ou une priorité haute (en retard, aujourd’hui, 7 prochains jours, sans échéance, plus tard) et permet de les cocher (`GET /api/todos/agenda`, `POST /api/todos/:documentId/:todoId`, qui crée une version de la page). Toutes les 5 minutes, la file `app` de l’API envoie les rappels arrivés à échéance (à l’heure indiquée, sinon à 9 h) à l’auteur de la page, en notification et par e-mail ; la table `TodoReminder` garantit un seul envoi par tâche et par échéance (changer l’échéance programme un nouveau rappel).

## Liens web

Un lien seul peut être affiché comme URL, embed ou aperçu visuel. Voir [le parcours et le format de sauvegarde](liens-web.md).

## Images locales

La commande `/image` ouvre le sélecteur. Le dépôt de fichiers est disponible à l’intérieur de cette fenêtre. Les fichiers passent par Express et sont stockés localement ; aucun service supplémentaire n’est nécessaire. Voir [upload, accès et sauvegardes](images.md).

## Sous-pages

Une page peut avoir une page parente (`Document.parentId`). La commande `/page` et le « + » de l’arborescence de la sidebar créent une sous-page puis l’ouvrent. Dans une page texte, la sous-page est aussi insérée comme bloc `::page[id]::` ; retirer ce bloc ne supprime pas la sous-page, qui reste listée sous « Sous-pages ». `GET /api/documents/:id` renvoie `ancestors` (fil d’Ariane) et `children` ; le bouton « Déplacer » envoie `parentId` dans `PUT /api/documents/:id`, l’API refusant une page déplacée sous elle-même ou sous une de ses sous-pages. Supprimer une page la met à la corbeille avec ses sous-pages (`Document.deleted_at`, `trashRootId`) : elles disparaissent de l’app, de la recherche et des outils de l’assistant, et se restaurent depuis `/trash` (ou avec `restore_page`) pendant 30 jours, à leur place ou à la racine si la page parente n’existe plus. L’API les supprime ensuite définitivement (au démarrage puis toutes les 6 heures), avec leur historique et leurs images ; la corbeille se vide aussi à la main. Elle se gère avec la permission `deleteDocument`.

## Dossiers

Les dossiers (`Folder`, `/api/folders`) rangent les pages racines ; une sous-page reste sous sa page parente et suit son dossier. Dans la sidebar, les dossiers sont fermés par défaut (état mémorisé dans le navigateur) et s’ouvrent seuls quand ils contiennent la page affichée ; leurs actions (nouvelle page, sous-dossier, renommer, déplacer, supprimer) n’apparaissent qu’au survol. Pages et dossiers se déplacent par glisser-déposer sur un dossier, ou sur « Pages » pour revenir à la racine ; « Déplacer la page » propose aussi les dossiers. Supprimer un dossier ne supprime aucune page : pages et sous-dossiers remontent d’un niveau. L’assistant dispose de `list_folders` et de `folderId` sur `create_page` / `move_page`.

## Sauvegarde et historique

```mermaid
sequenceDiagram
    participant UI as DocumentPage
    participant D as useDebounce
    participant API as API Express
    participant DB as PostgreSQL
    UI->>D: Modification via debouncedSave
    D->>D: Attendre 1000 ms sans nouvel appel
    D->>API: PUT /api/documents/:id
    API->>DB: Lire la version actuelle
    API->>DB: Créer DocumentHistory avec l’ancien contenu
    API->>DB: Mettre à jour Document et last_update
    API-->>UI: Document mis à jour
```

Un enregistrement encore en attente quand la page est quittée est envoyé immédiatement au lieu d’être perdu. La route `/document/:id` remonte la page à chaque changement de document.

La page consulte aussi `/api/document-histories/:id` pour les anciennes versions.

## Assistant IA

Le panneau « Assistant » (et la page `/assistant` pour les conversations globales) utilise `components/AiChat.tsx` et `/api/ai`. La page `/assistant` affiche l’historique à gauche (`components/ai/ConversationList.tsx` : regroupé par date, recherche, renommer, supprimer) et garde la conversation ouverte dans l’URL (`?c=id`) ; le panneau d’une page propose la même liste dans un menu déroulant. Le prompt système demande au modèle d’écrire des liens Markdown relatifs vers l’app (`[Suivi prix](/document/6)`, `/scraping-scheduler/{id}`, `/scraper/{id}`, `/user/{id}`, `/settings?tab=mcp`…) : `components/ai/ChatMarkdown.tsx` les affiche comme des liens internes (navigation sans rechargement), seulement pour les routes connues de `components/ai/appRoutes.ts` ; les autres liens s’ouvrent dans un nouvel onglet. L’onglet de `/settings` se lit dans l’URL. Le serveur appelle OpenRouter avec le modèle texte choisi dans Paramètres et exécute une boucle d’outils (`api/src/ai/`) qui couvre toute l’app : pages (lister, chercher, lire avec leurs rétroliens, créer, modifier avec `edit_page` / `append_to_page` / `rewrite_page`, déplacer, supprimer, icône et couverture avec `set_page_appearance`, versions avec `list_versions` / `restore_version`), to-do (`update_todos`, agenda avec `list_agenda`), notifications (`list_notifications`), tableurs (`set_cells`, grille A1–Z50 avec formules), dossiers, scrapers, planificateurs (URL, cron, activation), instances (`run_scrape`, `wait_for_instance`) et, pour les administrateurs, permissions des utilisateurs. Les outils appliquent les mêmes permissions que les routes et passent par les mêmes services (`api/src/services/`), notamment pour la planification BullMQ ; les suppressions ne sont faites que sur demande explicite. La réponse est diffusée en server-sent events (texte au fil de l’eau, outil en cours, actions terminées, puis `done`) ; le bouton « Arrêter » annule aussi l’appel OpenRouter. Derrière nginx, l’en-tête `X-Accel-Buffering: no` évite la mise en mémoire tampon du flux. Chaque modification passe par `reviseDocument` et crée donc une entrée d’historique ; la page ouverte est rechargée quand l’assistant la modifie. Une réponse qui a touché des pages enregistre ce qu’elle a fait (`AiTurn` : pages créées, modifiées avec la version d’avant, mises à la corbeille ; `api/src/services/aiUndoService.ts`). Le bouton « Annuler les modifications » sous la réponse met les pages créées à la corbeille, remet le contenu d’avant des pages modifiées et restaure les pages supprimées (`POST /api/ai/turns/:id/undo`). Si une page a été modifiée depuis par quelqu’un d’autre, l’app demande confirmation avant d’annuler. Les scrapers et planificateurs ne sont pas concernés. Les pièces jointes (images, PDF, fichiers texte ; 5 × 10 Mo) sont envoyées en data URL. `/image-ia` génère une image avec le modèle d’image et l’insère comme bloc image.

## Commandes de l’éditeur

Taper `/` ouvre un menu filtré par la suite de la saisie (sans tenir compte des accents ; les anciens noms comme `/checkbox`, `/divider` ou `/planificateur` fonctionnent toujours), défini dans `app/src/editor/slashCommands.ts`. Blocs : texte, titres 1 à 3, liste de tâches, liste à puces, liste numérotée, citation, séparateur, code, tableau. Insertions : sous-page (créée puis ouverte), image, image IA (avec `useAiChatBot`), planificateur, scrape d’une URL, date et heure. `/scrape` insère une ligne d’attente, crée une instance, interroge son statut périodiquement et remplace la ligne par le résultat.

Sources : [page document](../../../app/src/DocumentPage.tsx), [éditeur](../../../app/src/editor/TextDocumentEditor.tsx), [schéma Markdown](../../../app/src/editor/markdownNodes.ts), [commandes](../../../app/src/editor/slashCommands.ts), [bloc de code](../../../app/src/components/CodeBlock.tsx), [to-do](../../../app/src/components/TodoEditor.tsx), [temporisation](../../../app/src/hooks/useDebounce.ts), [bloc planificateur](../../../app/src/components/SchedulerBlock.tsx), [contrôleur document](../../../api/src/controllers/documentController.ts).
