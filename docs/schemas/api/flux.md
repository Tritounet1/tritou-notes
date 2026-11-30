# Flux API : connexion et scraping

## Connexion par cookie

```mermaid
sequenceDiagram
    participant UI as Frontend
    participant API as API Express
    participant DB as PostgreSQL
    UI->>API: POST /auth/login
    API->>DB: Rechercher utilisateur et permissions
    DB-->>API: Utilisateur et hash du mot de passe
    API->>API: Vérifier bcrypt et créer le JWT
    API-->>UI: Utilisateur + Set-Cookie auth_token
    UI->>API: GET /auth/me avec cookie
    API->>API: Décoder le JWT
    API->>DB: Vérifier utilisateur et charger permissions
    API-->>UI: Profil utilisateur
```

Le cookie est `httpOnly` et devient `secure` en production. `authHandler` accepte également `Authorization: Bearer …` si le cookie est absent. Le frontend transmet les cookies avec `credentials: "include"`.

## Scraping manuel

```mermaid
sequenceDiagram
    participant UI as Frontend
    participant API as API Express
    participant DB as PostgreSQL
    participant Q as Redis / BullMQ
    participant W as Worker
    participant Web as Site distant
    UI->>API: POST /api/instance-scrape avec URL
    API->>DB: Créer InstanceScrape (IN_QUEUE)
    API->>Q: Ajouter scrape-url avec id
    API-->>UI: 201 et identifiant de l’instance
    Q->>W: Consommer le job
    W->>DB: Passer en WORKING et chercher le scraper actif par origine
    W->>Web: Charger la page avec Puppeteer
    Web-->>W: HTML
    W->>W: Cheerio et exécution du code du scraper dans vm
    W->>DB: Historiser l’ancienne réponse si présente
    W->>DB: Enregistrer réponse et FINISHED
    UI->>API: GET /api/instance-scrape/:id
    API->>DB: Lire l’instance et son scraper
    API-->>UI: Statut et résultat
```

En cas d’échec, le worker enregistre un historique et une réponse d’erreur avec le statut `ERROR`. Il traite les jobs avec une concurrence de 1.

## Scraping planifié

```mermaid
flowchart LR
    Update["PUT du planificateur"] --> Activate["Activation avec expression cron"]
    Activate --> Repeat["Job répétable scheduler-ID dans BullMQ"]
    Repeat --> Worker["Worker reçoit schedulerId"]
    Worker --> Running["Planificateur RUNNING"]
    Running --> Instances["Scraper chaque instance liée"]
    Instances --> Done["ACTIVATE et calcul de next_run_at"]
    Worker -->|Erreur du traitement global| Error["Planificateur ERROR"]
```

Une instance créée avec `scrapingSchedulerId` n’est pas mise immédiatement en file. Lors de la désactivation, le contrôleur retire le job répétable. Un échec sur une instance est enregistré puis le traitement des autres continue ; il ne force pas à lui seul le planificateur en `ERROR`.

Sources : [connexion](../../../api/src/controllers/authController.ts), [cookies](../../../api/src/utils/cookieUtils.ts), [instances](../../../api/src/controllers/instanceScrapeController.ts), [planificateurs](../../../api/src/controllers/scrapingSchedulerController.ts), [worker](../../../api/src/worker.ts).

## Changement de mot de passe personnel

`POST /auth/change-password` est disponible pour tout compte authentifié, sans permission métier supplémentaire. `authHandler` identifie l’utilisateur depuis le JWT et la base. Le contrôleur utilise exclusivement `req.user.id` : un identifiant ou un rôle fourni dans le corps ne peut pas changer le compte cible.

Le mot de passe actuel est vérifié avant toute écriture. Le nouveau doit être une chaîne d’au moins 8 caractères et de 72 octets UTF-8 maximum, pour éviter la troncature de bcrypt. Seul le hash est enregistré. Les requêtes sans authentification, avec mot de passe actuel incorrect ou avec saisie invalide sont refusées.

Les routes `GET /api/settings` et `PUT /api/settings/:id` conservent leur middleware administrateur : un compte standard ne peut ni lire la configuration globale ni modifier les secrets OpenRouter ou SMTP, même par appel HTTP direct.

## Alertes et notifications

Après chaque exécution d’un planificateur, le worker ajoute une tâche `scheduler-run` à la file BullMQ `app`. Cette file est traitée par l’API (`api/src/jobs/appWorker.ts`), qui détient les réglages SMTP chiffrés que le worker n’a pas. L’API évalue alors les alertes actives du planificateur (`api/src/services/alertService.ts`) sur le dernier résultat valide de chaque URL : `BELOW` / `ABOVE` (seuil numérique, lu dans un texte comme « 1 299,90 € »), `CHANGES` et `CONTAINS`. Une alerte se déclenche quand la condition devient vraie pour un élément (ou quand sa valeur change), grâce à l’état gardé dans `SchedulerAlert.last_state`, et non à chaque exécution. Chaque déclenchement crée une `Notification` (cloche de la barre latérale) et, si demandé, un e-mail. Les alertes sont propres à chaque utilisateur (`/api/alerts`, outils `list_alerts`, `create_alert`, `delete_alert`).

## Recherche par le sens (embeddings)

Quand un modèle d’embeddings est choisi (Paramètres › Intelligence artificielle, `Settings.aiEmbeddingModel`, liste fournie par OpenRouter), chaque page est découpée en passages d’environ 1 200 caractères, préfixés par son titre. Chaque passage est converti en vecteur par OpenRouter (`/embeddings`) et rangé dans `PageChunk` ; un passage inchangé n’est pas recalculé (empreinte SHA-1 du texte et du modèle). Une page modifiée est réindexée 20 s après (tâche `embed-page`, une seule en attente par page), et une synchronisation tourne toutes les 30 minutes ou sur demande (`embed-sync`). La recherche convertit la question en vecteur et la compare (cosinus) à tous les passages, gardés en mémoire dans l’API, puisque PostgreSQL n’a pas d’index vectoriel ici (`api/src/services/semanticService.ts`). L’assistant s’en sert par l’outil `semantic_search` (aussi en MCP), et la palette ⌘K affiche « Par le sens » pour les questions de trois mots ou plus (`GET /api/documents/semantic`).

## Budget mensuel de l’IA

Les tokens consommés par l’assistant, les actions IA et les tâches planifiées sont comptés par personne et par mois, dans le fuseau de l’espace (`AiUsageMonth`, `api/src/services/aiBudgetService.ts`). Le budget est celui de la personne (`User.aiMonthlyTokens`), sinon le défaut de l’espace (`Settings.aiMonthlyTokens`) ; sans les deux, il est illimité. Une notification part à 80 %, puis à 100 % (par e-mail aussi). Une fois le budget atteint, les nouvelles demandes sont refusées (429) jusqu’au 1er du mois. Les administrateurs règlent les budgets et voient la consommation dans Paramètres › Intelligence artificielle (`/api/ai/budgets`). Chacun voit son pourcentage dans l’assistant (`/api/ai/budget`).

## Création de scraper avec l’assistant

« Créer avec l’assistant » (page Scrapers, administrateurs) ouvre l’assistant avec la page à scraper et ce qu’il faut en tirer (`/assistant?prompt=…`). L’outil `inspect_page` fait ouvrir la page par le worker, dans le même bac à sable que les scrapers et avec JavaScript (tâche `inspect-url`). Il en décrit la structure : blocs répétés avec leur sélecteur, leur nombre, un exemple, lien, image et prix ; titres, JSON-LD, méta et extrait HTML (`api/src/scraping/outline.ts`). L’instance d’inspection est supprimée ensuite. L’assistant écrit alors le code, crée et active le scraper, le teste avec `run_scrape` et `wait_for_instance`, et le corrige jusqu’à obtenir les bons champs.

## Canaux de notification

Chaque utilisateur peut recevoir une copie de ses notifications sur Telegram (jeton de bot et discussion), Discord (webhook) ou un webhook HTTPS. Le webhook reçoit un POST JSON `{ event, title, body, link, sent_at }`, signé si un secret est donné (`X-Tritou-Signature: sha256=<HMAC du corps>`). Chaque canal choisit ses types : `alert`, `failure`, `reminder`, `mention`, `assistant` ; `notify()` les lui envoie en arrière-plan (`api/src/services/channelService.ts`). Les réglages sont chiffrés en base et jamais renvoyés. Les appels ne visent que des adresses publiques (même garde que le scraping, sans suivre les redirections). Le dernier échec est affiché dans Paramètres › Notifications, qui permet aussi d’envoyer un test (`/api/notification-channels`).

## Pagination

Un scraper peut suivre le lien « page suivante » (`Scraper.next_page_selector`, sélecteur CSS) jusqu’à `max_pages` pages (1 à 20). Après la première page, si le code a renvoyé une liste, le worker lit le lien dans le même bac à sable que le code (Cheerio, y compris sans le JavaScript de la page). Il ouvre la page suivante sous le même garde réseau, relance le code et ajoute les éléments. Il s’arrête quand le lien manque, quand la page a déjà été vue, quand une page ne renvoie rien ou à la limite. Le délai total du scrape augmente avec le nombre de pages (au plus cinq fois la moitié du délai de base). Ces réglages se font sur la page du scraper, et par l’assistant (`create_scraper`, `update_scraper`).

## Changements entre deux exécutions

`GET /api/scraping-schedulers/:id/changes` (`api/src/services/changesService.ts`, outil `scheduler_changes`) compare, pour chaque URL, le dernier résultat valide avec le précédent de l’historique. Les éléments sont reconnus d’une exécution à l’autre par leur lien ou leur titre. La réponse liste les nouveaux, les disparus et les modifiés, champ par champ, avec la variation en % des nombres (un prix lu dans « 89,90 € »). La page du planificateur l’affiche (« Dernière exécution »). `GET /api/scraping-schedulers/:id/history.csv` exporte tous les éléments de toutes les exécutions (date, URL, élément, puis les champs simples).

## Nouvelles tentatives et échecs répétés

Pendant l’exécution d’un planificateur, une URL qui échoue est retentée deux fois, à 30 s d’intervalle (`SCRAPE_RETRIES`, `SCRAPE_RETRY_DELAY_MS`). Seul l’échec de la dernière tentative est enregistré dans l’historique et incrémente `InstanceScrape.consecutive_failures`, remis à zéro par un succès. Quand une URL atteint 3 exécutions ratées d’affilée, le worker la signale dans la tâche `scheduler-run`, et l’API prévient une seule fois les administrateurs et les utilisateurs qui ont une alerte sur ce planificateur, par notification et par e-mail. La page Planificateurs résume la santé de chacun : URL en échec, série d’échecs, taux de réussite récent et dernière erreur.

## Tâches planifiées de l’assistant

Un `AiSchedule` (titre, consigne, cron) est programmé dans la file `app` (`ai-schedule-{id}`, fuseau `SCHEDULER_TIMEZONE`) et reprogrammé au démarrage de l’API. À chaque échéance, ou avec « Lancer maintenant », l’API exécute la consigne avec les outils de l’assistant, au nom de son utilisateur et avec ses permissions actuelles, dans la conversation dédiée de la tâche (créée à la première exécution). Elle notifie ensuite l’utilisateur avec le début de la réponse, par e-mail aussi si demandé. Si l’utilisateur n’a plus accès à l’assistant, l’échec est noté et notifié. Gestion : `/api/ai/schedules`, la page Assistant, ou les outils `create_ai_schedule`, `list_ai_schedules` et `delete_ai_schedule`.

## Lancer un planificateur maintenant

`POST /api/scraping-schedulers/:id/run` (permission `useScraper`, aussi l’outil `run_scheduler` de l’assistant) ajoute une exécution immédiate de toutes les URL du planificateur à la file `scrape`. Elle est refusée si le planificateur est déjà en cours ou ne suit aucune URL. Une exécution manuelle tourne aussi pour un planificateur désactivé, qui le reste, et ne change pas sa prochaine exécution planifiée. Les pages Planificateurs et planificateur suivent l’exécution jusqu’à la fin (rafraîchissement toutes les 3 s).
