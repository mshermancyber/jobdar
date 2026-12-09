import type { IJobCollector } from "./interface.js";

/**
 * Singleton registry for all job collectors.
 *
 * Usage:
 *   import { collectorRegistry } from "../collectors/registry.js";
 *   collectorRegistry.register(myCollector);
 *   const all = collectorRegistry.getAll();
 */
class CollectorRegistry {
  private readonly collectors = new Map<string, IJobCollector>();

  /** Register a collector. Replaces any existing collector with the same name. */
  register(collector: IJobCollector): void {
    this.collectors.set(collector.name, collector);
  }

  /** Return every registered collector. */
  getAll(): IJobCollector[] {
    return Array.from(this.collectors.values());
  }

  /** Return a single collector by name, or undefined. */
  get(name: string): IJobCollector | undefined {
    return this.collectors.get(name);
  }
}

/** Singleton instance — the one registry to rule them all. */
export const collectorRegistry = new CollectorRegistry();
