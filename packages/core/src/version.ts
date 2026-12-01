/**
 * Version of the deterministic rules (threading, topics, chats, heuristics).
 * Bump it whenever a rule change could alter a result: decisions made under an
 * older version may then be re-decided (see events/materialize.ts).
 */
export const RULES_VERSION = 1;
