# Architecture du frontend

Le frontend utilise React, TypeScript, React Router, Tailwind et Vite. Les pages sont dans `app/src/`, les composants partagés dans `components/`.

```mermaid
flowchart TD
    Main["main.tsx"] --> App["App.tsx"]
    App --> Auth["AuthProvider / AuthContext"]
    Auth --> Check["GET /auth/me au chargement"]
    Auth --> Router["BrowserRouter"]
    Router --> Nav["Navigation"]
    Router --> Public["Pages sans ProtectedRoute"]
    Router --> Guard["ProtectedRoute"]
    Guard -->|Connecté| Pages["Pages de gestion"]
    Guard -->|Déconnecté| Login["Redirection /login"]
    Public --> Fetch["apiFetch"]
    Pages --> Fetch
    Fetch --> API["API Express"]
```

`AuthProvider` expose l’utilisateur, `login`, `logout`, `isAdmin` et `hasPermission` via `useAuth`. Il attend la vérification `/auth/me` avant d’afficher l’application. `ProtectedRoute` vérifie la connexion ; les permissions sont utilisées par les pages et contrôlées côté API.

## Navigation

| Chemin | Page | ProtectedRoute |
| --- | --- | --- |
| `/` | Redirection vers `/dashboard` | Non |
| `/login` | `LoginPage.tsx` | Non |
| `/register` | `RegisterPage.tsx`, inscription par invitation | Non |
| `/admin-auth` | `AdminAuthPage.tsx`, premier administrateur | Non |
| `/document/:id` | `DocumentPage.tsx`, dont lecture publique | Non |
| `/dashboard` | `Dashboard.tsx` | Oui |
| `/scrapers`, `/scraper/:id` | Liste et édition des scrapers | Oui |
| `/instances` | `InstancesScrapePage.tsx` | Oui |
| `/scraping-schedulers`, `/scraping-scheduler/:id` | Liste et édition des planificateurs | Oui |
| `/users`, `/user/:id` | Liste et édition des utilisateurs | Oui |
| `/settings` | Mot de passe personnel ; configuration globale pour les administrateurs | Oui |

## Mobile

Sous 840 px, la barre latérale devient un tiroir. Une barre d’onglets en bas d’écran (`components/MobileTabBar.tsx`) donne Accueil, Aujourd’hui, une nouvelle page, l’Assistant et le menu ; elle tient compte de la zone sûre des iPhone. Sur un écran tactile (`pointer: coarse`), l’éditeur de texte n’affiche pas la bulle de mise en forme, que le menu du téléphone recouvre. Une barre d’outils se place alors juste au-dessus du clavier (`editor/MobileToolbar.tsx`, position calculée avec `visualViewport`) : blocs (« / »), titres, listes, indentation, gras, italique, code, actions IA, commentaire, annuler, rétablir et fermer le clavier. Pendant l’édition, la barre d’onglets s’efface (`body.editor-keyboard`).

## Thème clair et sombre

Les couleurs sont des jetons Tailwind (`@theme` dans `app/src/index.css`), redéfinis sous `:root[data-theme="dark"]`. Le bouton à côté de la déconnexion fait défiler Système → Clair → Sombre ; le choix est enregistré sur l’appareil (`localStorage`, clé `theme`, `app/src/utils/theme.ts`). Un script dans `index.html` pose `data-theme` avant le premier affichage (pas de flash), et le thème « Système » suit les changements du réglage de l’OS. Les surfaces « encre » (cases cochées, boutons sombres) et les surfaces néon gardent un contraste fixe grâce à quelques règles dédiées.

## Application installable (PWA)

`app/public/manifest.webmanifest` (icônes dans `app/public/icons/`, raccourcis Aujourd’hui et Assistant) et le service worker `app/public/sw.js`, enregistré en production seulement (`main.tsx`), rendent l’app installable sur ordinateur et mobile. Le service worker ne touche ni à l’API ni aux autres origines : les pages passent par le réseau d’abord, avec le dernier `index.html` en secours hors ligne, et les fichiers `/assets/` (noms hachés) sont servis depuis le cache. Sans réseau, l’app s’ouvre donc mais ses données restent indisponibles. nginx revalide `sw.js`, `theme.js` et le manifeste à chaque visite, comme `index.html`.

## Accès à l’API

`apiFetch` préfixe les chemins avec `VITE_API_URL` (par défaut `http://localhost:3000`), utilise `Content-Type: application/json` et inclut les cookies. L’état métier est principalement local aux pages ; l’authentification est partagée par contexte.

Sources : [entrée](../../../app/src/main.tsx), [routes](../../../app/src/App.tsx), [contexte](../../../app/src/components/AuthProvider.tsx), [protection](../../../app/src/components/ProtectedRoute.tsx), [client HTTP](../../../app/src/api.ts).

## Paramètres personnels et administration

L’icône des paramètres est visible pour tous les utilisateurs connectés. Un compte `USER` voit uniquement le formulaire de changement de mot de passe : aucune requête `/api/settings` n’est envoyée. Les sections IA (OpenRouter), SMTP et MCP, ainsi que leur chargement, sont réservées à `ADMIN`.

Le formulaire demande le mot de passe actuel et la confirmation du nouveau. Les contrôles de saisie sont également appliqués côté API ; masquer des sections dans le frontend ne remplace pas l’autorisation serveur.
