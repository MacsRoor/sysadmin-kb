export interface SeedStep { position: number; title: string; details: string; command: string }
export interface SeedEntry {
  slug: string; section: string; kind: string; severity: string; title: string; summary: string
  body: string; tags: string[]; steps: SeedStep[]
}
export interface SeedSection { id: string; title: string; description: string; icon: string; sort_order: number }
export interface Seed { sections: SeedSection[]; entries: SeedEntry[] }
export function loadSeed(): Promise<Seed>
export function toStatements(seed: Seed): string[]
export function normalizeTag(tag: string): string
export function sql(value: unknown): string
