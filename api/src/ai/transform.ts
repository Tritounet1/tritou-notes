import type { AiConfig, Usage } from "./openrouter";
import { completeText } from "./openrouter";

// AI actions on a selection of a page: summarize, translate, rephrase, turn into tasks…

export const TRANSFORMS = {
  summarize: "Résume ce texte en quelques phrases claires, dans sa langue.",
  shorten: "Raccourcis ce texte d’environ moitié en gardant l’essentiel, dans sa langue.",
  rephrase: "Reformule ce texte pour qu’il soit plus clair et fluide, sans changer son sens ni sa langue.",
  fix: "Corrige l’orthographe, la grammaire et la ponctuation de ce texte sans changer son style ni sa langue.",
  formal: "Réécris ce texte dans un ton plus professionnel, dans sa langue.",
  tasks: "Transforme ce texte en liste de tâches concrètes à faire, au format Markdown « - [ ] tâche », une par ligne, dans sa langue. Ne réponds que par la liste.",
  translate: "Traduis ce texte en {language}. Garde la mise en forme Markdown.",
  explain: "Explique simplement ce texte (contexte, termes difficiles), en français.",
} as const;

export type TransformAction = keyof typeof TRANSFORMS;

export const isTransform = (value: unknown): value is TransformAction => typeof value === "string" && value in TRANSFORMS;

const MAX_INPUT = 12_000;

/** The transformed text (Markdown). */
export const transformText = async (config: AiConfig, action: TransformAction, text: string, language: string, onUsage?: (usage: Usage) => void) => {
  const instruction = TRANSFORMS[action].replace("{language}", language || "anglais");
  const answer = await completeText(
    config,
    [
      {
        role: "system",
        content: `${instruction} Le texte vient d’une page Markdown : conserve sa mise en forme utile (listes, gras, liens). Réponds uniquement par le résultat, sans introduction ni guillemets.`,
      },
      { role: "user", content: text.slice(0, MAX_INPUT) },
    ],
    { maxTokens: Math.min(4000, Math.max(300, Math.ceil(text.length / 2))), onUsage },
  );
  return answer.trim();
};
