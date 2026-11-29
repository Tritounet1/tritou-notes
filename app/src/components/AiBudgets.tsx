import { useEffect, useState } from "react";
import { apiFetch } from "../api";

// Administrators: monthly AI token budgets (workspace default, per user) and this month's usage.

interface UserBudget {
  id: number;
  username: string;
  ownLimit: number | null;
  used: number;
  cost: number;
  limit: number | null;
}

const tokens = (n: number) => n.toLocaleString("fr-FR");

export const AiBudgets = ({ settingsId, defaultLimit, onFeedback }: { settingsId: number; defaultLimit: number | null; onFeedback: (type: "success" | "error", message: string) => void }) => {
  const [users, setUsers] = useState<UserBudget[] | null>(null);
  const [workspace, setWorkspace] = useState(defaultLimit === null ? "" : String(defaultLimit));
  const load = () =>
    apiFetch("/api/ai/budgets")
      .then((res) => (res.ok ? res.json() : []))
      .then(setUsers)
      .catch(() => setUsers([]));
  useEffect(() => {
    void load();
  }, []);

  const saveDefault = async () => {
    const res = await apiFetch(`/api/settings/${settingsId}`, { method: "PUT", body: JSON.stringify({ aiMonthlyTokens: workspace.trim() === "" ? null : Number(workspace) }) }).catch(() => null);
    onFeedback(res?.ok ? "success" : "error", res?.ok ? "Budget par défaut enregistré" : "Le budget n’a pas pu être enregistré");
    if (res?.ok) void load();
  };

  const saveUser = async (user: UserBudget, value: string) => {
    const res = await apiFetch(`/api/ai/budgets/${user.id}`, { method: "PUT", body: JSON.stringify({ monthlyTokens: value.trim() === "" ? null : Number(value) }) }).catch(() => null);
    if (!res?.ok) return onFeedback("error", "Le budget n’a pas pu être enregistré");
    void load();
  };

  return (
    <section className="flex flex-col gap-4 border-t border-line-soft pt-6">
      <div className="flex flex-col gap-1">
        <h3 className="font-display text-lg font-bold text-ink">Budget mensuel</h3>
        <p className="text-sm text-muted">Tokens d’IA par personne et par mois (assistant, actions IA, tâches planifiées). Une notification part à 80 % puis à 100 % ; au-delà, l’IA est en pause jusqu’au 1er du mois. Vide : illimité.</p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="label w-56">
          Par défaut (tokens / mois)
          <input type="number" min={0} step={10000} value={workspace} onChange={(event) => setWorkspace(event.target.value)} placeholder="Illimité" className="input" />
        </label>
        <button type="button" onClick={() => void saveDefault()} className="btn-secondary">Enregistrer</button>
      </div>
      {users && users.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-line">
          <table className="w-full text-left text-sm">
            <thead className="bg-paper-soft text-xs text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">Personne</th>
                <th className="px-3 py-2 font-medium">Ce mois-ci</th>
                <th className="px-3 py-2 font-medium">Budget propre</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => {
                const share = user.limit ? Math.min(1, user.used / user.limit) : 0;
                return (
                  <tr key={user.id} className="border-t border-line-soft">
                    <td className="px-3 py-2 font-medium text-ink">{user.username}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-col gap-1">
                        <span className="font-mono text-xs text-ink-2">
                          {tokens(user.used)}
                          {user.limit !== null && ` / ${tokens(user.limit)}`}
                          {user.cost > 0 && ` · ${user.cost.toLocaleString("fr-FR", { style: "currency", currency: "USD", maximumFractionDigits: 2 })}`}
                        </span>
                        {user.limit !== null && (
                          <span className="h-1.5 w-40 overflow-hidden rounded-full bg-chip">
                            <span className={`block h-full rounded-full ${share >= 1 ? "bg-danger" : share >= 0.8 ? "bg-coral" : "bg-neon-dot"}`} style={{ width: `${share * 100}%` }} />
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        min={0}
                        step={10000}
                        defaultValue={user.ownLimit ?? ""}
                        placeholder="Par défaut"
                        aria-label={`Budget de ${user.username}`}
                        onBlur={(event) => event.target.value !== String(user.ownLimit ?? "") && void saveUser(user, event.target.value)}
                        className="input min-h-8 w-36 text-xs"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
