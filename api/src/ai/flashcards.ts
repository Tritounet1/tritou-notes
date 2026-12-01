import { completeText, type AiConfig, type Usage } from "./openrouter";
import { parseCards } from "../utils/flashcards";

// Revision cards written by the AI from a page: short questions, precise answers.

const PROMPT =
  "Tu prépares des cartes de révision (questions / réponses, à la manière d’Anki) à partir de la page ci-dessous. " +
  "Couvre les notions importantes : définitions, différences, étapes, chiffres à retenir. Une notion par carte, question courte et précise, réponse en une à trois phrases. " +
  "Si la page contient déjà des questions de révision, utilise-les et rédige leurs réponses à partir de la page. Écris dans la langue de la page. " +
  "Réponds uniquement par un tableau JSON : [{\"question\": \"…\", \"answer\": \"…\"}], 25 cartes au plus.";

export const generateCards = async (config: AiConfig, title: string, text: string, onUsage?: (usage: Usage) => void) => {
  const answer = await completeText(config, [{ role: "user", content: [{ type: "text", text: `${PROMPT}\n\n# ${title}\n\n${text.slice(0, 40_000)}` }] }], { maxTokens: 6000, onUsage });
  return parseCards(answer);
};
