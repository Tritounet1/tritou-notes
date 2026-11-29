# À faire

Limites connues et pistes d'amélioration, à reprendre plus tard.

## Blocs planificateur dans les pages (`::scheduler[id]::`)

- [ ] **Pages publiques : le bloc reste « introuvable » pour les lecteurs non connectés.**
  L'aperçu (`GET /api/scraping-schedulers/:id/preview`) passe par `authHandler` puis exige la permission `accessScrapersPage` ; seul le chemin d'un document public est ouvert sans session (`PUBLIC_DOCUMENT_PATH` dans `api/src/middlewares/authMiddleware.ts`).
  Piste : servir l'aperçu sous le document, par exemple `GET /api/documents/:id/schedulers/:schedulerId`, autorisé quand la page est publique **et** contient `::scheduler[schedulerId]::`. Ne renvoyer que ce que le bloc affiche (titre, `display`, résultats), sans les URL d'erreur ni les autres réglages.

- [ ] **Images scrapées chargées depuis les sites d'origine.**
  `SchedulerDisplayRenderer` affiche les images avec leur URL d'origine (`referrerPolicy="no-referrer"`, chargement différé) : le navigateur du lecteur contacte ces sites, et une image protégée contre le hotlinking reste vide.
  Piste : un proxy d'images dans l'API (mise en cache, taille et type limités, mêmes règles réseau que `api/src/scraping/networkGuard.ts`), ou une copie des images par le worker au moment du scrape.

## Technique et qualité

- [ ] **Tests de bout en bout dans la CI** (Playwright) : éditeur de texte, listes de tâches, assistant, blocs planificateur. Les vérifications d'interface sont aujourd'hui faites à la main.
- [ ] **Sauvegardes automatiques** de PostgreSQL et du dossier d'images (`IMAGE_STORAGE_PATH`), avec un test de restauration.
- [ ] **Suivi des erreurs** de l'API et du worker (Sentry ou logs structurés en JSON).
- [ ] **Limiteurs de tentatives dans Redis** (`api/src/utils/failureLimiter.ts`) : en mémoire, ils sont remis à zéro au redémarrage et ne sont pas partagés entre plusieurs instances de l'API.
- [ ] **Harmoniser le schéma Prisma** : `DESACTIVATE` / `DISABLE`, `created_at` à côté de `authorId`, `InstanceScrapes` en majuscule (migration de renommage à prévoir).
- [ ] **Ménage signalé par Knip** : `@testing-library/user-event` inutilisé, export `scraperCompletionSource` inutilisé, `api/vitest.integration.config.mts` vu comme inutilisé.
- [ ] **Découper les gros fichiers** : `app/src/ScraperPage.tsx`, `app/src/components/AiChat.tsx`.
