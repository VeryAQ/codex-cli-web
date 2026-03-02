import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import {
  COMPOSER_DRAFT_BY_THREAD_STORAGE_KEY,
  composerDraftKeyForThreadId,
  readComposerDraftByThread,
} from "../features/composer-draft-cache";

export function useComposerDraftCache(input: {
  currentThreadId: string | null;
}): {
  composerText: string;
  setComposerText: Dispatch<SetStateAction<string>>;
} {
  const [draftByThread, setDraftByThread] = useState<Record<string, string>>(() => readComposerDraftByThread());

  const activeDraftKey = useMemo(() => composerDraftKeyForThreadId(input.currentThreadId), [input.currentThreadId]);

  const [composerText, setComposerTextState] = useState<string>(() => draftByThread[activeDraftKey] ?? "");

  useEffect(() => {
    const nextText = draftByThread[activeDraftKey] ?? "";
    setComposerTextState((prevText) => (prevText === nextText ? prevText : nextText));
  }, [activeDraftKey, draftByThread]);

  const setComposerText = useCallback(
    (nextTextOrUpdater: SetStateAction<string>) => {
      setComposerTextState((prevText) => {
        const nextText = typeof nextTextOrUpdater === "function" ? (nextTextOrUpdater as (prev: string) => string)(prevText) : nextTextOrUpdater;
        setDraftByThread((prevDraftByThread) => {
          const currentText = prevDraftByThread[activeDraftKey] ?? "";
          if (currentText === nextText) return prevDraftByThread;

          if (!nextText) {
            if (!(activeDraftKey in prevDraftByThread)) return prevDraftByThread;
            const nextDraftByThread = { ...prevDraftByThread };
            delete nextDraftByThread[activeDraftKey];
            return nextDraftByThread;
          }

          return {
            ...prevDraftByThread,
            [activeDraftKey]: nextText,
          };
        });
        return nextText;
      });
    },
    [activeDraftKey],
  );

  useEffect(() => {
    localStorage.setItem(COMPOSER_DRAFT_BY_THREAD_STORAGE_KEY, JSON.stringify(draftByThread));
  }, [draftByThread]);

  return {
    composerText,
    setComposerText,
  };
}
