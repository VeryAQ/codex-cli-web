type RankedItem<T> = {
  item: T;
  key: string;
  score: number;
};

// Normalize user input and candidate text to keep matching case-insensitive.
function normalizeToken(value: string): string {
  return value.trim().toLowerCase();
}

// Return a sortable score for fuzzy matching; lower means better match.
export function fuzzyMatchScore(query: string, target: string): number | null {
  const normalizedQuery = normalizeToken(query);
  const normalizedTarget = normalizeToken(target);

  if (!normalizedQuery) return normalizedTarget.length * 0.01;
  if (!normalizedTarget) return null;

  // Prefix matches should always be ranked before loose subsequence matches.
  if (normalizedTarget.startsWith(normalizedQuery)) {
    return (normalizedTarget.length - normalizedQuery.length) * 0.01;
  }

  let queryIndex = 0;
  // Track positional quality to rank earlier and tighter matches higher.
  let lastMatchIndex = -1;
  let firstMatchIndex = -1;
  let totalGap = 0;

  for (let targetIndex = 0; targetIndex < normalizedTarget.length && queryIndex < normalizedQuery.length; targetIndex += 1) {
    if (normalizedTarget[targetIndex] !== normalizedQuery[queryIndex]) continue;
    if (firstMatchIndex < 0) firstMatchIndex = targetIndex;
    if (lastMatchIndex >= 0) totalGap += targetIndex - lastMatchIndex - 1;
    lastMatchIndex = targetIndex;
    queryIndex += 1;
  }

  if (queryIndex !== normalizedQuery.length) return null;

  // Lower score means better: earlier hits and tighter character grouping win.
  return 1 + firstMatchIndex * 0.05 + totalGap * 0.1 + (normalizedTarget.length - normalizedQuery.length) * 0.01;
}

// Filter and rank arbitrary items with fuzzy matching against a derived key.
export function rankByFuzzyMatch<T>(items: readonly T[], query: string, getKey: (item: T) => string): T[] {
  const rankedItems: RankedItem<T>[] = [];

  for (const item of items) {
    const key = getKey(item);
    const score = fuzzyMatchScore(query, key);
    if (score === null) continue;
    rankedItems.push({ item, key, score });
  }

  rankedItems.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    return a.key.localeCompare(b.key);
  });

  return rankedItems.map((entry) => entry.item);
}
