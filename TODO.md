# À faire

Limites connues et pistes d'amélioration, à reprendre plus tard.

## Blocs planificateur dans les pages (`::scheduler[id]::`)

- [ ] **Pages publiques : le bloc reste « introuvable » pour les lecteurs non connectés.**
  L'aperçu (`GET /api/scraping-schedulers/:id/preview`) passe par `authHandler` puis exige la permission `accessScrapersPage` ; seul le chemin d'un document public est ouvert sans session (`PUBLIC_DOCUMENT_PATH` dans `api/src/middlewares/authMiddleware.ts`).
  Piste : servir l'aperçu sous le document, par exemple `GET /api/documents/:id/schedulers/:schedulerId`, autorisé quand la page est publique **et** contient `::scheduler[schedulerId]::`. Ne renvoyer que ce que le bloc affiche (titre, `display`, résultats), sans les URL d'erreur ni les autres réglages.

- [ ] **Images scrapées chargées depuis les sites d'origine.**
  `SchedulerDisplayRenderer` affiche les images avec leur URL d'origine (`referrerPolicy="no-referrer"`, chargement différé) : le navigateur du lecteur contacte ces sites, et une image protégée contre le hotlinking reste vide.
  Piste : un proxy d'images dans l'API (mise en cache, taille et type limités, mêmes règles réseau que `api/src/scraping/networkGuard.ts`), ou une copie des images par le worker au moment du scrape.
