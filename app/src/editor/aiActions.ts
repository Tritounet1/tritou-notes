// AI actions on the selected text (format bar "IA").

export const AI_ACTIONS: { action: string; label: string; language?: string }[] = [
  { action: "summarize", label: "Résumer" },
  { action: "rephrase", label: "Reformuler" },
  { action: "shorten", label: "Raccourcir" },
  { action: "fix", label: "Corriger les fautes" },
  { action: "formal", label: "Ton professionnel" },
  { action: "tasks", label: "En faire une liste de tâches" },
  { action: "explain", label: "Expliquer" },
  { action: "translate", label: "Traduire en anglais", language: "anglais" },
  { action: "translate", label: "Traduire en espagnol", language: "espagnol" },
  { action: "translate", label: "Traduire en français", language: "français" },
];

export interface AiRequest {
  action: string;
  label: string;
  language?: string;
  text: string;
  from: number;
  to: number;
}

