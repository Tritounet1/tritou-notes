import { useEffect } from "react";
import { useLocation } from "react-router-dom";

// The browser tab says where you are: "TODO Sostag · Tritou Notes".

const APP = "Tritou Notes";

export const pageTitle = (...parts: (string | null | undefined)[]) => [...parts.map((part) => part?.trim()).filter(Boolean), APP].join(" · ");

/** Sets the tab title while the calling page is shown (nothing while `title` is undefined). */
export const usePageTitle = (...parts: (string | null | undefined)[]) => {
  const title = parts.some((part) => part === undefined) ? null : pageTitle(...parts);
  useEffect(() => {
    if (title) document.title = title;
  }, [title]);
};

const STATIC: Record<string, string> = {
  "/dashboard": "Accueil",
  "/today": "Aujourd’hui",
  "/graph": "Graphe des pages",
  "/scrapers": "Scrapers",
  "/instances": "Instances",
  "/scraping-schedulers": "Planificateurs",
  "/users": "Utilisateurs",
  "/trash": "Corbeille",
  "/settings": "Paramètres",
  "/quick-add": "Ajouter une tâche",
  "/login": "Connexion",
  "/register": "Inscription",
  "/admin-auth": "Premier compte",
};

/** Titles of the pages that have no item of their own (the others set theirs with usePageTitle). */
export const RouteTitle = () => {
  const { pathname } = useLocation();
  useEffect(() => {
    const label = STATIC[pathname === "/" ? "/dashboard" : pathname];
    if (label) document.title = pageTitle(label);
    // Item pages show a generic title until their item has loaded.
    else if (/^\/(document|scraper|scraping-scheduler|user)\//.test(pathname) || pathname === "/assistant") document.title = APP;
  }, [pathname]);
  return null;
};
