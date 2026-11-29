import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { apiFetch } from "../api";
import type { CommentThread } from "../components/CommentsPanel";

// Comment threads of the open page (signed-in readers): the threads, the panel, the passage
// being commented and the thread shown (?comment=id opens it, from a notification).

export const usePageComments = (documentId: number | null, isAuthenticated: boolean, text: string, onOpenPanel: () => void) => {
  // Comment threads (signed-in readers): the panel, the passage being commented, the open thread.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedComment = Number(searchParams.get("comment")) || null;
  const [showComments, setShowComments] = useState(Boolean(linkedComment));
  const [threads, setThreads] = useState<CommentThread[]>([]);
  const [draftQuote, setDraftQuote] = useState<string | null>(null);
  const [activeComment, setActiveComment] = useState<number | null>(linkedComment);
  const documentLoaded = documentId;
  const loadComments = useCallback(() => {
    if (!isAuthenticated || documentLoaded === null) return;
    apiFetch(`/api/comments?documentId=${documentLoaded}`)
      .then((res) => (res.ok ? res.json() : []))
      .then(setThreads)
      .catch(() => undefined);
  }, [isAuthenticated, documentLoaded]);
  useEffect(() => {
    loadComments();
  }, [loadComments]);
  // Opened from a notification (?comment=id): the panel shows that thread.
  useEffect(() => {
    if (!linkedComment) return;
    setShowComments(true);
    onOpenPanel();
    setActiveComment(linkedComment);
    setSearchParams((params) => {
      params.delete("comment");
      return params;
    }, { replace: true });
    // onOpenPanel only closes the other panel: not a reason to run again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedComment, setSearchParams]);
  const openComments = (quote: string | null, threadId: number | null = null) => {
    setShowComments(true);
    onOpenPanel();
    setDraftQuote(quote);
    setActiveComment(threadId);
  };
  const plainText = text.replace(/[*_`~]/g, "");
  const isAnchored = (quote: string) => plainText.includes(quote.split("\n").map((line) => line.trim()).find(Boolean) ?? quote);
  const openThreads = threads.filter((thread) => !thread.resolved_at);
  return { threads, openThreads, loadComments, showComments, setShowComments, draftQuote, setDraftQuote, activeComment, setActiveComment, openComments, isAnchored };
};
