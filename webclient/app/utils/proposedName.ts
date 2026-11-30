// Client-side mirror of the server's name validation in
// `server/src/routes/feedback/proposed_edits/property.rs`, so a person learns what
// to fix before submitting instead of from a rejected request (#3863).

// Room-code shapes the data pipeline puts in front of a room name: TUMonline codes
// (`5402.EG.230D`, `4503.EG.03-43`) and Roomfinder ids (`01.05.033@5605`).
const ROOM_CODE_PREFIX_RE =
  /^(?:[0-9]{4}\.[0-9A-Za-z-]+\.[0-9A-Za-z-]+|[0-9A-Za-z.-]+@[0-9A-Za-z]+)\s*\(/;

/**
 * Strips the entry's own room code from a `{id} ({name})` display string.
 *
 * The pipeline prepends the room code to curated names itself, so `{id} (X)` and
 * `X` mean the same thing and only `X` belongs in `names.csv`.
 */
export function stripOwnRoomCode(id: string, name: string): string {
  const trimmed = name.trim();
  if (!trimmed.startsWith(id)) return trimmed;
  const rest = trimmed.slice(id.length).trim();
  if (!rest.startsWith("(") || closingParenthesisIndex(rest) !== rest.length - 1) return trimmed;
  return rest.slice(1, -1).trim();
}

// Index of the parenthesis closing the one at index 0, or -1 if it is unbalanced.
function closingParenthesisIndex(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i;
  }
  return -1;
}

/** Whether `name` still looks like a `{room code} (...)` display string. */
export function startsWithRoomCode(name: string): boolean {
  return ROOM_CODE_PREFIX_RE.test(name.trim());
}

export type ProposedName =
  | { kind: "unchanged" }
  | { kind: "room_code_prefix" }
  | { kind: "changed"; name: string };

/**
 * Classifies what a person typed into the name field of entry `id`.
 *
 * Retyping the current display name is no change: sending it would freeze the
 * generated usage label into `names.csv` (#3181).
 */
export function classifyProposedName(
  id: string,
  displayName: string | null,
  input: string
): ProposedName {
  const name = stripOwnRoomCode(id, input);
  if (!name) return { kind: "unchanged" };
  if (displayName !== null && name === stripOwnRoomCode(id, displayName))
    return { kind: "unchanged" };
  if (startsWithRoomCode(name)) return { kind: "room_code_prefix" };
  return { kind: "changed", name };
}
