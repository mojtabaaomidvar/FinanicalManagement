/** Renderer-independent visual state. No database access or recommendation generation. */
export const EVENT_TYPES = new Set([
  'assistant.opened', 'assistant.closed', 'assistant.thinking', 'assistant.responding',
  'assistant.suggestion_available', 'assistant.error', 'user.interaction', 'module.changed',
  'application.background', 'application.foreground',
]);

export class ActivityScheduler {
  constructor(activities, mapping, random = Math.random) {
    this.activities = activities;
    this.mapping = mapping;
    this.random = random;
    this.lastActivity = new Map();
    this.lastCategory = new Map();
    this.recent = [];
  }

  select(context, now) {
    if (context.background || context.assistantOpen || context.criticalInteraction || context.reducedMotion || !context.animationsEnabled) return null;
    const categories = this.mapping.moduleCategories[context.module] ?? this.mapping.moduleCategories.home;
    const pool = this.activities.filter(activity => categories.includes(activity.category)
      && now - (this.lastActivity.get(activity.id) ?? -Infinity) >= activity.cooldown.seconds
      && now - (this.lastCategory.get(activity.category) ?? -Infinity) >= activity.cooldown.categorySeconds
      && !this.recent.slice(-2).includes(activity.id));
    const total = pool.reduce((sum, activity) => sum + activity.ambientWeight, 0);
    let cursor = this.random() * total;
    for (const activity of pool) {
      cursor -= activity.ambientWeight;
      if (cursor <= 0) return activity;
    }
    return null;
  }

  record(activity, now) {
    this.lastActivity.set(activity.id, now);
    this.lastCategory.set(activity.category, now);
    this.recent = [...this.recent.slice(-5), activity.id];
  }
}

export class BehaviorController {
  constructor() {
    this.context = {
      module: 'home', assistantOpen: false, background: false, criticalInteraction: false,
      reducedMotion: false, animationsEnabled: true,
    };
    this.mode = 'idle';
    this.lastInteraction = -Infinity;
  }

  dispatch(event, now = 0) {
    if (!event || !EVENT_TYPES.has(event.type)) throw new TypeError('Unknown companion event');
    switch (event.type) {
      case 'assistant.opened': this.context.assistantOpen = true; this.mode = 'observing'; break;
      case 'assistant.closed': this.context.assistantOpen = false; this.mode = 'idle'; break;
      case 'assistant.thinking': this.context.assistantOpen = true; this.mode = 'thinking'; break;
      case 'assistant.responding': this.context.assistantOpen = true; this.mode = 'responding'; break;
      case 'assistant.error': this.mode = this.context.assistantOpen ? 'concerned' : 'idle'; break;
      case 'assistant.suggestion_available':
        // Only an open assistant may acknowledge its own real event. No homepage signal.
        if (this.context.assistantOpen) this.mode = 'observing';
        break;
      case 'user.interaction':
        this.lastInteraction = now;
        this.context.criticalInteraction = Boolean(event.critical || event.keyboardOpen || event.editing);
        if (!this.context.assistantOpen) this.mode = this.context.criticalInteraction ? 'observing' : 'idle';
        break;
      case 'module.changed':
        if (typeof event.module !== 'string' || !event.module.trim()) throw new TypeError('module.changed requires a module name');
        this.context.module = event.module;
        break;
      case 'application.background': this.context.background = true; break;
      case 'application.foreground': this.context.background = false; break;
    }
    return this.mode;
  }
}
