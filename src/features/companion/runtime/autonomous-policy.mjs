const IDLE_POSES = [
  { id: 'look-left', weight: 1 }, { id: 'look-right', weight: 1 },
  { id: 'look-up', weight: .65 }, { id: 'look-down', weight: .65 },
  { id: 'tap', weight: .25 },
  { id: 'jump', weight: .18 }, { id: 'sleep-sequence', weight: .12 },
];

/** Host-only affinity for the existing equipment route; approved asset JSON stays untouched. */
export function activityMappingForHost(mapping) {
  return { ...mapping, moduleCategories: { ...mapping.moduleCategories, repairs: ['repair'] } };
}

/** Host-only appearance policy; authored activity outfit bindings remain untouched. */
export function outfitForHostModule(module) {
  return ({
    home: 'plain', family: 'plain', finance: 'studying', cooking: 'cooking',
    cleaning: 'cleaning', inventory: 'shopping', vehicles: 'repairs', repairs: 'repairs',
  })[module] ?? 'plain';
}

/** Bounded authored core sequences, not held poses that can trap the companion asleep. */
export class CorePoseScheduler {
  constructor(motions, random = Math.random) {
    this.random = random;
    this.poses = IDLE_POSES.filter(pose => motions[pose.id]);
    this.recent = [];
  }
  select(current) {
    const pool = this.poses.filter(pose => pose.id !== current && !this.recent.slice(-2).includes(pose.id));
    const total = pool.reduce((sum, pose) => sum + pose.weight, 0);
    if (!total) return null;
    let cursor = this.random() * total;
    for (const pose of pool) {
      cursor -= pose.weight;
      if (cursor <= 0) { this.recent = [...this.recent.slice(-3), pose.id]; return pose.id; }
    }
    return null;
  }
}
