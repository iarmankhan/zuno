export interface BudgetState {
  readonly iterationsUsed: number;
  readonly iterationLimit: number;
  readonly tokensInUsed: number;
  readonly tokensOutUsed: number;
  readonly tokenBudgetUsd: number | null;
  readonly costUsdSoFar: number;
}

export class Budget {
  constructor(private readonly state: { -readonly [K in keyof BudgetState]: BudgetState[K] }) {}

  snapshot(): BudgetState {
    return { ...this.state };
  }

  consumeIteration(): void {
    this.state.iterationsUsed += 1;
  }

  recordTokens(input: number, output: number): void {
    this.state.tokensInUsed += input;
    this.state.tokensOutUsed += output;
  }

  recordCost(usd: number): void {
    this.state.costUsdSoFar += usd;
  }

  iterationsExhausted(): boolean {
    return this.state.iterationsUsed >= this.state.iterationLimit;
  }

  costExhausted(): boolean {
    return this.state.tokenBudgetUsd !== null && this.state.costUsdSoFar >= this.state.tokenBudgetUsd;
  }
}
