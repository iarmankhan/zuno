// Slack delivers @-mentions in the message body as `<@USERID>`. The
// leading mention(s) are virtually always how the user addressed the
// bot — without stripping, the agent sees "<@U07XXX>" tokens and
// misinterprets them as a request to ping a real user. Strip one or
// more leading mentions and trim. In-body mentions are preserved as
// task context (e.g. "remind me to ping @sarah tomorrow" — the agent
// can't ping anyone but the name is still useful signal).
export function stripLeadingMentions(text: string): string {
  return text.replace(/^(?:\s*<@[A-Z0-9]+>)+\s*/i, '').trim();
}
