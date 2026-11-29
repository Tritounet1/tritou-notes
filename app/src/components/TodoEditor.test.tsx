import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { pastedLines } from "../utils/todoText";
import { TodoEditor } from "./TodoEditor";

const data = (...titles: [string, boolean?][]) =>
  JSON.stringify({ todos: titles.map(([title, completed = false], index) => ({ id: `t${index}`, title, description: "", completed, createdAt: "2026-11-01T10:00:00.000Z" })) });

const saved = (onChange: ReturnType<typeof vi.fn>) => JSON.parse(onChange.mock.calls.at(-1)![0]).todos as { title: string; completed: boolean; description: string }[];

const paste = (element: Element, text: string) => {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.assign(event, { clipboardData: { getData: () => text } });
  fireEvent(element, event);
};

describe("TodoEditor", () => {
  it("adds tasks one after the other with Enter, without saving on load", () => {
    const onChange = vi.fn();
    render(<TodoEditor data={data()} onChange={onChange} />);
    expect(onChange).not.toHaveBeenCalled();
    const draft = screen.getByRole("textbox", { name: "Nouvelle tâche" });
    expect(document.activeElement).toBe(draft);
    fireEvent.change(draft, { target: { value: "Pain" } });
    fireEvent.keyDown(draft, { key: "Enter" });
    fireEvent.change(draft, { target: { value: "Lait" } });
    fireEvent.keyDown(draft, { key: "Enter" });
    expect(saved(onChange).map((todo) => todo.title)).toEqual(["Pain", "Lait"]);
    expect(document.activeElement).toBe(draft);
  });

  it("turns a pasted list into one task per line", () => {
    const onChange = vi.fn();
    render(<TodoEditor data={data(["Pain"])} onChange={onChange} />);
    paste(screen.getByRole("textbox", { name: "Nouvelle tâche" }), "- Œufs\n- [ ] Beurre\n\n3. Café");
    expect(saved(onChange).map((todo) => todo.title)).toEqual(["Pain", "Œufs", "Beurre", "Café"]);
  });

  it("splits a task with Enter, checks it with Ctrl+Enter and merges it back with Backspace", () => {
    const onChange = vi.fn();
    render(<TodoEditor data={data(["Pain Lait"], ["Café"])} onChange={onChange} />);
    const [first] = screen.getAllByRole("textbox", { name: "Titre de la tâche" }) as HTMLTextAreaElement[];
    first.setSelectionRange(4, 4);
    fireEvent.keyDown(first, { key: "Enter" });
    expect(saved(onChange).map((todo) => todo.title)).toEqual(["Pain", "Lait", "Café"]);

    const second = screen.getAllByRole("textbox", { name: "Titre de la tâche" })[1] as HTMLTextAreaElement;
    expect(document.activeElement).toBe(second);
    second.setSelectionRange(0, 0);
    fireEvent.keyDown(second, { key: "Backspace" });
    expect(saved(onChange).map((todo) => todo.title)).toEqual(["PainLait", "Café"]);

    const cafe = screen.getAllByRole("textbox", { name: "Titre de la tâche" })[1];
    fireEvent.keyDown(cafe, { key: "Enter", ctrlKey: true });
    expect(saved(onChange).find((todo) => todo.title === "Café")?.completed).toBe(true);
    expect(screen.getByRole("button", { name: "Terminées (1)" })).toBeTruthy();
  });

  it("moves a task with Alt+arrows and removes an empty one on Enter", () => {
    const onChange = vi.fn();
    render(<TodoEditor data={data(["A"], ["B"])} onChange={onChange} />);
    const [a] = screen.getAllByRole("textbox", { name: "Titre de la tâche" });
    fireEvent.keyDown(a, { key: "ArrowDown", altKey: true });
    expect(saved(onChange).map((todo) => todo.title)).toEqual(["B", "A"]);

    const b = screen.getAllByRole("textbox", { name: "Titre de la tâche" })[0];
    fireEvent.change(b, { target: { value: "" } });
    fireEvent.keyDown(b, { key: "Enter" });
    expect(saved(onChange).map((todo) => todo.title)).toEqual(["A"]);
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Nouvelle tâche" }));
  });

  it("adds a note with Shift+Enter and clears finished tasks", async () => {
    const onChange = vi.fn();
    render(<TodoEditor data={data(["A"], ["B", true])} onChange={onChange} />);
    const [a] = screen.getAllByRole("textbox", { name: "Titre de la tâche" });
    fireEvent.keyDown(a, { key: "Enter", shiftKey: true });
    const note = screen.getByRole("textbox", { name: "Note de la tâche" });
    fireEvent.change(note, { target: { value: "au marché" } });
    expect(saved(onChange)[0].description).toBe("au marché");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Supprimer les tâches terminées" })));
    expect(saved(onChange).map((todo) => todo.title)).toEqual(["A"]);
  });

  it("shows tasks without inputs when read-only", () => {
    render(<TodoEditor data={data(["A"], ["B", true])} onChange={vi.fn()} readOnly />);
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.getByText("A")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "B" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("pastedLines", () => {
  it("drops list markers and empty lines", () => {
    expect(pastedLines("- a\n* b\n+ c\n1. d\n2) e\n• f\n- [x] g\n[ ] h\n\n  i  ")).toEqual(["a", "b", "c", "d", "e", "f", "g", "h", "i"]);
  });

  it("makes a sub-task with Tab, back with Shift+Tab, and checks sub-tasks with their task", () => {
    const onChange = vi.fn();
    render(<TodoEditor data={data(["Voyage"], ["Billets"])} onChange={onChange} />);
    const billets = screen.getByDisplayValue("Billets");
    fireEvent.keyDown(billets, { key: "Tab" });
    expect(JSON.parse(onChange.mock.calls.at(-1)![0]).todos[1].parentId).toBe("t0");
    fireEvent.click(screen.getByRole("checkbox", { name: "Voyage" }));
    expect(saved(onChange).map((todo) => todo.completed)).toEqual([true, true]);
    fireEvent.keyDown(screen.getByDisplayValue("Billets"), { key: "Tab", shiftKey: true });
    expect(JSON.parse(onChange.mock.calls.at(-1)![0]).todos[1].parentId).toBeUndefined();
  });

  it("sets a due date, a priority and a reminder from the task options", () => {
    const onChange = vi.fn();
    render(<TodoEditor data={data(["Garage"])} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Échéance, priorité et rappel" }));
    fireEvent.change(screen.getByLabelText("Date d’échéance"), { target: { value: "2030-01-15" } });
    fireEvent.change(screen.getByLabelText("Heure d’échéance"), { target: { value: "18:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Haute" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Me le rappeler/ }));
    expect(JSON.parse(onChange.mock.calls.at(-1)![0]).todos[0]).toMatchObject({ due: "2030-01-15T18:30", priority: "high", remind: true });
    fireEvent.click(screen.getByRole("button", { name: "Retirer l’échéance" }));
    const last = JSON.parse(onChange.mock.calls.at(-1)![0]).todos[0];
    expect(last.due).toBeUndefined();
    expect(last.remind).toBeUndefined();
  });
});
