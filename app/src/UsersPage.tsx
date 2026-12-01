import { useEffect, useState } from "react";
import { Dialog } from "./components/Dialog";
import { useNavigate } from "react-router-dom";
import { apiFetch } from "./api";
import { useAuth } from "./hooks/useAuth";
import { downloadFrom } from "./utils/download";

const EMAIL = /[^\s,;<>"']+@[^\s,;<>"']+\.[^\s,;<>"']+/g;

interface User {
  id: number;
  email: string;
  username: string;
  role: "USER" | "ADMIN";
}

export const UsersPage = () => {
  const { isAdmin } = useAuth();
  const navigate = useNavigate();
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    if (!isAdmin) {
      navigate("/dashboard");
      return;
    }

    const fetchUsers = async () => {
      try {
        const response = await apiFetch("/api/users");
        if (response.ok) {
          const data = await response.json();
          setUsers(data);
        }
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    };

    fetchUsers();
  }, [isAdmin, navigate]);

  // One or more addresses (typed, pasted or read from a CSV file): one request, a summary.
  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const emails = [...new Set(inviteEmail.match(EMAIL) ?? [])];
    if (!emails.length) return setError("Aucune adresse e-mail trouvée.");
    setSending(true);
    setError("");
    setSuccess("");
    try {
      const response = await apiFetch("/api/admin-auth/invitations", { method: "POST", body: JSON.stringify({ emails }) });
      const data = await response.json().catch(() => null);
      if (!response.ok) return setError(data?.message || "Erreur lors de l’envoi");
      const parts = [
        data.sent.length && `${data.sent.length} invitation${data.sent.length > 1 ? "s" : ""} envoyée${data.sent.length > 1 ? "s" : ""}`,
        data.existing.length && `déjà inscrit : ${data.existing.join(", ")}`,
        data.invalid.length && `invalide : ${data.invalid.join(", ")}`,
        data.failed.length && `échec de l’envoi : ${data.failed.join(", ")}`,
      ].filter(Boolean);
      if (data.sent.length) {
        setSuccess(parts.join(" · "));
        setInviteEmail("");
      } else setError(parts.join(" · "));
    } catch {
      setError("Erreur lors de l’envoi");
    } finally {
      setSending(false);
    }
  };

  if (!isAdmin) {
    return null;
  }

  if (loading) {
    return <p className="py-24 text-center text-muted">Chargement...</p>;
  }

  const closeInvite = () => {
    setShowInviteModal(false);
    setError("");
    setSuccess("");
    setInviteEmail("");
  };

  return (
    <div className="max-w-[1120px] mx-auto px-5 sm:px-10 pt-6 sm:pt-10 pb-16 flex flex-col gap-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1 className="page-title">Utilisateurs</h1>
          <p className="text-[15px] text-ink-2">
            {users.length} membre{users.length > 1 ? "s" : ""} dans l’espace
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => downloadFrom("/api/users/export.csv", "utilisateurs.csv").catch((failure) => setError(failure instanceof Error ? failure.message : "Export impossible"))}
            className="btn-secondary"
            title="Nom, e-mail, rôle et permissions de chaque membre"
          >
            Exporter (CSV)
          </button>
          <button type="button" onClick={() => setShowInviteModal(true)} className="btn-primary">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            Inviter
          </button>
        </div>
      </div>

      <div className="card overflow-hidden">
        {users.length === 0 ? (
          <p className="px-6 py-12 text-center text-muted">Aucun utilisateur</p>
        ) : (
          <ul className="divide-y divide-line-soft">
            {users.map((user) => (
              <li key={user.id}>
                <button
                  type="button"
                  onClick={() => navigate(`/user/${user.id}`)}
                  className="w-full px-4 py-3 flex items-center gap-3 hover:bg-paper-soft transition text-left cursor-pointer"
                >
                  <span
                    className={`w-[34px] h-[34px] flex-none rounded-full flex items-center justify-center text-xs font-bold text-ink ${
                      user.role === "ADMIN" ? "bg-neon" : "bg-indigo-soft"
                    }`}
                  >
                    {user.username.slice(0, 2).toUpperCase()}
                  </span>
                  <span className="flex-1 min-w-0 flex flex-col">
                    <span className="text-sm font-semibold text-ink truncate">{user.username}</span>
                    <span className="font-mono text-xs text-muted truncate">{user.email}</span>
                  </span>
                  <span
                    className={`pill ${
                      user.role === "ADMIN" ? "bg-ink text-neon" : "bg-chip text-ink-2"
                    }`}
                  >
                    {user.role === "ADMIN" ? "Admin" : "Utilisateur"}
                  </span>
                  <svg className="w-4 h-4 flex-none text-muted" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M9 5l7 7-7 7" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {showInviteModal && (
        <Dialog onClose={() => setShowInviteModal(false)} className="modal max-w-md" labelledBy="invite-title">
            <form onSubmit={handleInvite} className="p-6 flex flex-col gap-4">
              <h3 id="invite-title" className="section-title">
                Inviter des utilisateurs
              </h3>

              {error && (
                <div className="px-4 py-3 rounded-[10px] bg-danger-tint text-danger-ink text-sm">{error}</div>
              )}

              {success && (
                <div className="px-4 py-3 rounded-[10px] bg-neon-tint text-neon-ink text-sm flex items-center gap-2">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M5 13l4 4L19 7" />
                  </svg>
                  {success}
                </div>
              )}

              <label className="label">
                E-mails
                <textarea
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  className="input min-h-24 py-2.5"
                  placeholder={"utilisateur@exemple.com\nautre@exemple.com"}
                  required
                  autoFocus
                />
                <span className="text-xs font-normal text-muted">
                  Une ou plusieurs adresses (une par ligne, ou séparées par des virgules), 100 au plus. Chacune reçoit un e-mail d’invitation valable 7 jours.
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-[13px] font-medium text-indigo-ink hover:text-ink">
                <input
                  type="file"
                  accept=".csv,.txt,text/csv,text/plain"
                  className="sr-only"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) return;
                    const found = (await file.text()).match(EMAIL) ?? [];
                    setInviteEmail((current) => [...new Set([...(current.match(EMAIL) ?? []), ...found])].join("\n"));
                    if (!found.length) setError("Aucune adresse e-mail dans ce fichier.");
                  }}
                />
                ↑ Lire les adresses d’un fichier CSV
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={closeInvite} className="btn-secondary">
                  Annuler
                </button>
                <button type="submit" disabled={sending || !!success} className="btn-primary">
                  {sending ? "Envoi..." : "Inviter"}
                </button>
              </div>
            </form>
        </Dialog>
      )}
    </div>
  );
};
