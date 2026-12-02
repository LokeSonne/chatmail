/** Gmail system labels the app reads and writes. */
export const LABEL = { inbox: 'INBOX', unread: 'UNREAD', sent: 'SENT' } as const;

/**
 * Whether a message is in the Inbox. Unknown labels (mail cached before labels
 * were kept, or demo mail) count as in the Inbox, so nothing is hidden by accident.
 */
export function inInboxFromLabels(labels: readonly string[] | undefined): boolean {
  return !labels || labels.length === 0 || labels.includes(LABEL.inbox);
}

export function applyLabelChange(labels: readonly string[], add: readonly string[], remove: readonly string[]): string[] {
  const out = labels.filter((l) => !remove.includes(l));
  for (const l of add) if (!out.includes(l)) out.push(l);
  return out;
}
