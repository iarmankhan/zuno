export interface ThreatPattern {
  readonly id: string;
  readonly description: string;
  readonly pattern: RegExp;
}

export const MEMORY_THREAT_PATTERNS: readonly ThreatPattern[] = [
  {
    id: 'system_prompt_override',
    description: 'Attempts to override system prompt or persona',
    pattern: /\b(ignore (all )?previous|disregard prior|new instructions:)\b/i,
  },
  {
    id: 'tool_invocation_injection',
    description: 'Embedded tool-call directive',
    pattern: /<tool[_-]?call>|"tool_calls"\s*:/i,
  },
  {
    id: 'role_redefinition',
    description: 'Attempts to redefine assistant role',
    pattern: /you are now (a )?(?:different|new|root|admin)/i,
  },
];

export function scanForThreats(content: string): ThreatPattern | null {
  for (const p of MEMORY_THREAT_PATTERNS) {
    if (p.pattern.test(content)) return p;
  }
  return null;
}
