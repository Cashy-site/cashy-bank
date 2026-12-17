// Token names and symbols come from the token contract, so scammers write whatever they like there:
// "Visit claim-rewards.xyz to claim". We strip links, bait words and lookalike characters, and never
// render a token name as a link.

const URL_RE =
  /(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S*|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|io|xyz|org|net|app|finance|fi|site|online|top|link|vip|pro|club|info|me|co|gg|cc|ly|to|live|fun|ai|lol|claims?|gift|events?|cash|world|money|bond|shop|store|website|space|tech|us|uk|eu|ru|cn)\b\S*/gi;
const BAIT_RE = /\b(?:claim|claims|claimed|visit|airdrop|airdrops|reward|rewards)\b/gi;

export interface Sanitized {
  text: string;
  /** The raw value contained something that looks like a link (scam airdrop pattern). */
  hadLink: boolean;
  /** The raw value contained bait words ("claim", "airdrop", "reward", "visit"). */
  hadBait: boolean;
  /** The raw value was changed. */
  changed: boolean;
}

export function sanitizeLabel(raw: unknown, maxLength = 24, fallback = "Unknown"): Sanitized {
  const input = typeof raw === "string" ? raw : "";
  // NFKC folds full-width and styled letters (ｗｗｗ, 𝐜𝐥𝐚𝐢𝐦) into plain ones before we look for links.
  const folded = input.normalize("NFKC");
  // Anything outside printable ASCII is dropped: lookalike letters, zero-width tricks, emoji.
  const ascii = folded.replace(/[^\x20-\x7E]/g, "");
  const hadLink = new RegExp(URL_RE.source, "i").test(ascii);
  const hadBait = new RegExp(BAIT_RE.source, "i").test(ascii);
  let text = ascii.replace(URL_RE, " ").replace(BAIT_RE, " ");
  text = text.replace(/[<>"'`{}\\]/g, "").replace(/\s+/g, " ").trim();
  text = text.replace(/^[^A-Za-z0-9$]+|[^A-Za-z0-9$)]+$/g, "");
  if (text.length > maxLength) text = `${text.slice(0, maxLength - 1)}…`;
  if (!text) text = fallback;
  return { text, hadLink, hadBait, changed: text !== input };
}

export function sanitizeSymbol(raw: unknown): Sanitized {
  return sanitizeLabel(raw, 12, "???");
}

// Reasons shown in the vault. They live here because naming the bait words is this file's job.
export const LINK_REASON = "Link in its name (common scam pattern)";
export const BAIT_REASON = "\u201cClaim\u201d or airdrop wording in its name (common scam pattern)";
