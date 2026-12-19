export interface FixtureOption {
  value: string;
  label: string;
  subtitle?: string;
  data?: { tier: string };
  children?: FixtureEntry[];
}

export type FixtureEntry = FixtureOption | { id: string; label: string; children: FixtureEntry[] };

export interface ChoiceFixtureDriver {
  searching(query: string): boolean;
  searchAttempts(query: string): number;
  searchAborted(query: string): boolean;
  finishSearch(query: string, options: FixtureEntry[]): void;
  failSearch(query: string): void;
  lookingUp(): boolean;
  lookupAborted(): boolean;
  finishLookup(options: FixtureOption[]): void;
  matrixLoading(): boolean;
  finishMatrix(): void;
  readonlyCustomer(): void;
  disableMatrix(): void;
  value(): {
    customer: string;
    tags: string[];
    currency: string;
    contact: string;
    rating: Record<string, string>;
    permissions: Record<string, string[]>;
  };
}

declare global {
  interface Window {
    choicesFixture: ChoiceFixtureDriver;
  }
}
