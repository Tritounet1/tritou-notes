# À faire

Limites connues et pistes d'amélioration, à reprendre plus tard.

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
