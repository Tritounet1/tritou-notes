import { QuickAddForm } from "./components/QuickAddForm";

// /quick-add: the task form alone (PWA shortcut "Ajouter une tâche", bookmarks, home screen).

export const QuickAddPage = () => (
  <div className="mx-auto flex max-w-[560px] flex-col gap-5 px-6 pt-12 pb-16">
    <h1 className="page-title text-[34px]">Ajouter une tâche</h1>
    <QuickAddForm />
  </div>
);
