import * as THREE from 'three';
import { ReferenceCoreRuntime } from './vendor/reference-core-runtime.mjs';
import { ReferenceMvpRuntime } from './vendor/reference-mvp-runtime.mjs';
import { CompanionRuntime, disposeTree } from './vendor/character-runtime.mjs';
import { ActivityScheduler } from './vendor/behavior.mjs';
import { activityMappingForHost, CorePoseScheduler } from './autonomous-policy.mjs';
import { outfitForHostModule } from '../model/events.ts';

const activity = ReferenceMvpRuntime.prototype;

// The 250 mm robot faces +Z. Leave room at the left for the projected knuckle and ripple.
const standing = { target: [0, .125, 0], span: .315, slope: .12 };
const reclining = { target: [0, .094, -.08], span: .345, slope: .72 };
const sleepMotions = new Set(['sleep', 'lie-down', 'wake-up', 'stand-up', 'sleep-sequence']);

/** R04 Core and both R05 activity manifests share one character, mixer and live rig. */
export class IntegratedCompanionRuntime extends ReferenceCoreRuntime {
  constructor(options) {
    super({ ...options, ambient: false });
    this.screenEffect = options.screenEffect;
    this.mobile = options.mobile ?? (() => matchMedia('(pointer: coarse)').matches || matchMedia('(max-width: 700px)').matches);
    this.abort = new AbortController();
    this.activityMode = false;
    this.autonomousEnabled = true;
    this.autonomousPending = false;
    this.nextAutonomousAt = Infinity;
    this.activityRequest = 0;
  }

  async json(path) {
    const response = await fetch(this.url(path), { signal: this.abort.signal });
    if (!response.ok) throw new Error(`Companion manifest ${response.status}`);
    return response.json();
  }

  async load(path) {
    const response = await fetch(this.url(path), { signal: this.abort.signal });
    if (!response.ok) throw new Error(`Companion asset ${response.status}`);
    const bytes = await response.arrayBuffer();
    if (this.disposed) throw new Error('Companion load cancelled');
    const result = await this.loader.parseAsync(bytes, this.base.href);
    if (this.disposed) { disposeTree(result.scene); throw new Error('Companion load cancelled'); }
    return result;
  }

  async init() {
    const [_, manifests] = await Promise.all([
      super.init(),
      Promise.all(['reference_mvp_r05.json', 'reference_expansion_r05.json']
        .map(name => this.json('ActivityDefinitions/' + name))),
    ]);
    if (this.disposed) return this;
    for (const manifest of manifests) {
      if (manifest.masterAsset !== this.core.masterAsset || manifest.rigContract !== this.core.rigContract
        || manifest.appearanceRevision !== 'R04' || manifest.outfitRevision !== 'R05') throw new Error('Companion revision differs');
    }
    this.activities = manifests.flatMap(manifest => manifest.activities);
    if (this.activities.length !== 36 || new Set(this.activities.map(item => item.id)).size !== 36) throw new Error('Companion activity catalog differs');
    this.activityViews = Object.assign({}, ...manifests.map(manifest => manifest.timeline));
    this.outfitOptions = [{ id: 'plain', path: null }, ...manifests[0].outfits];
    this.outfitDefinitions = new Map(this.outfitOptions.map(item => [item.id, item]));
    this.propDefinitions = new Map(manifests.flatMap(manifest => manifest.props).map(item => [item.id, item]));
    this.propDrivers = new Map([...new Set(manifests.flatMap(manifest => manifest.propDrivers))].map(name => {
      const driver = new THREE.Group(); driver.name = name; this.character.add(driver); return [name, driver];
    }));
    this.character.updateMatrixWorld(true);
    const inverse = this.character.matrixWorld.clone().invert();
    this.socketCarriers = new Map();
    for (const name of new Set(this.activities.flatMap(item => item.requiredSockets))) {
      const socket = this.bones.get(name);
      if (!socket) throw new Error(`Missing companion socket ${name}`);
      const carrier = new THREE.Group(); carrier.matrixAutoUpdate = false;
      carrier.matrix.multiplyMatrices(inverse, socket.matrixWorld).invert(); socket.add(carrier);
      this.socketCarriers.set(name, carrier);
    }
    this.finishAtLoopBoundary = true;
    this.activityMapping = activityMappingForHost(manifests[0].moduleMapping);
    this.scheduler = new ActivityScheduler(this.activities, this.activityMapping, this.random);
    this.corePoseScheduler = new CorePoseScheduler(this.core.motions, this.random);
    this.nextAutonomousAt = this.simulationTime + this.nextAutonomousDelay();
    await this.setOutfit(outfitForHostModule(this.behavior.context.module));
    this.emit('catalog-ready', { activities: this.activities.map(item => item.id) });
    this.renderOnce();
    return this;
  }

  isMobileTap() { return this.mobile(); }
  createGlass() {
    super.createGlass();
    this.screenTapElement?.removeEventListener('animationend', this.onScreenTapAnimationEnd);
    this.screenTapElement = this.screenEffect;
    this.screenTapElement?.addEventListener('animationend', this.onScreenTapAnimationEnd);
  }

  async startActivity(id) {
    if (!this.canAnimate() || this.behavior.context.assistantOpen) return false;
    const request = ++this.activityRequest;
    const interrupted = () => this.disposed || request !== this.activityRequest || !this.canAnimate() || this.behavior.context.assistantOpen;
    if (this.currentActivity) await this.returnToIdle();
    if (interrupted()) return false;
    if (this.motionId !== 'idle' || this.afterMotion) {
      this.requestMotion('idle');
      await new Promise(resolve => {
        const complete = () => {
          if (this.motionId !== 'idle' && !interrupted()) return;
          this.removeEventListener('core-motion', complete); this.removeEventListener('idle', complete); this.removeEventListener('behavior', complete); resolve();
        };
        this.addEventListener('core-motion', complete); this.addEventListener('idle', complete); this.addEventListener('behavior', complete); complete();
      });
    }
    if (interrupted()) return false;
    this.activityMode = true; this.glass.visible = false; this.cameraView = 'activity'; this.transition = null;
    try {
      const started = await CompanionRuntime.prototype.startActivity.call(this, id);
      if (!started && request === this.activityRequest && !this.disposed && !this.currentActivity) this.playIdle();
      return started;
    }
    catch (error) { this.activityMode = false; this.switchMotion('idle', true); throw error; }
  }
  playActivityClip(name, loop) { activity.playActivityClip.call(this, name, loop); }
  prepareProps(item, generation) { return activity.prepareProps.call(this, item, generation); }
  clearProps() {
    for (const prop of this.props) for (const mesh of prop.boundParts ?? []) prop.add(mesh);
    CompanionRuntime.prototype.clearProps.call(this);
  }
  playIdle() {
    this.activityMode = false; this.cameraView = 'scene'; this.switchMotion('idle', true);
  }
  finishActivity() {
    CompanionRuntime.prototype.finishActivity.call(this);
    this.nextAutonomousAt = this.simulationTime + this.nextAutonomousDelay();
  }
  returnToIdle() {
    return this.currentActivity ? CompanionRuntime.prototype.returnToIdle.call(this) : super.returnToIdle();
  }
  step(dt) {
    if (!this.active || this.disposed) return;
    if (this.activityMode && this.currentActivity) CompanionRuntime.prototype.step.call(this, dt);
    else super.step(dt);
    this.runAutonomousBehavior();
  }
  updateRendering() {
    // The host and visibility observers can arrive between master and core-package loading.
    if (!this.core || !this.active || !this.glass) return;
    super.updateRendering();
  }
  nextAutonomousDelay() {
    const [minimum, maximum] = this.activityMapping?.ambientIntervalSeconds ?? [35, 75];
    return minimum + this.random() * (maximum - minimum);
  }
  runAutonomousBehavior() {
    if (!this.autonomousEnabled || this.autonomousPending || !this.canAnimate() || this.behavior.context.assistantOpen
      || this.behavior.context.criticalInteraction || this.behavior.context.background || this.currentActivity
      || this.afterMotion || !['idle', 'sleep'].includes(this.motionId) || this.simulationTime < this.nextAutonomousAt) return;
    this.nextAutonomousAt = this.simulationTime + this.nextAutonomousDelay();
    if (this.random() < .78) {
      const candidate = this.scheduler.select(this.behavior.context, this.simulationTime);
      if (candidate) {
        this.autonomousPending = true;
        const attempt = this.startActivity(candidate.id).catch(error => { this.emit('error', { message: error.message }); return false; })
          .finally(() => { this.autonomousPending = false; });
        void attempt;
        return attempt;
      }
    }
    const pose = this.corePoseScheduler.select(this.motionId);
    if (pose) { this.requestMotion(pose); return pose; }
    return null;
  }
  handleScreenTouch(event) {
    if (this.canAnimate()) this.nextAutonomousAt = Math.max(this.nextAutonomousAt, this.simulationTime + 24);
    return super.handleScreenTouch(event);
  }
  // R04 changes motion and R05 starts an activity through different camera hooks.
  updateCameraView() { this.updateView(); }
  updateView() {
    if (!this.core) return;
    if (this.motionId === 'tap' && !this.isMobileTap()) return super.updateView();

    const id = this.currentActivity?.id;
    const view = this.activityViews?.[id]?.view;
    const frame = sleepMotions.has(this.motionId) ? reclining : standing;
    // Keep the authored space for props, but never orbit to the side to show them.
    const [x, y, z] = view?.target ?? frame.target;
    const span = view ? Math.max(.298, view.span) * 1.06 : frame.span;
    const slope = view ? (id === 'family.rest' ? .7 : .22) : frame.slope;
    const distance = span / (2 * Math.tan(this.camera.fov * Math.PI / 360) * Math.min(1, this.camera.aspect));
    this.camera.position.set(x, y + distance * slope, z + distance);
    this.camera.lookAt(x, y, z);
  }
  applyExpression() {
    if (this.activityMode) activity.applyExpression.call(this);
    else super.applyExpression();
  }
  view(name) {
    if (this.activityMode) activity.view.call(this, name);
    else super.view(name);
  }
  resize() {
    // Spend at most the existing desktop pixel budget on dense mobile screens.
    // The base constructor also calls resize, before the companion is loaded.
    if (!this.disposed && this.quality.dpr === 1 && navigator.hardwareConcurrency > 4) {
      const width = this.canvas.clientWidth;
      const ratio = width > 0 ? Math.min(devicePixelRatio || 1, 1.25, Math.max(1, 112 / width)) : 1;
      if (ratio !== this.renderer.getPixelRatio()) this.renderer.setPixelRatio(ratio);
    }
    super.resize();
  }
  playMotion(id) {
    if (this.currentActivity || this.activityMode) return false;
    return super.playMotion(id);
  }
  reactToBehavior(event, mode) {
    if (!this.core) return;
    const blocked = this.behavior.context.assistantOpen || this.behavior.context.criticalInteraction || this.behavior.context.background;
    if (blocked || event.type === 'module.changed') {
      ++this.generation; ++this.requestGeneration; ++this.activityRequest;
      if (this.currentActivity) this.finishActivity();
      else if (this.activityMode && this.glass) this.playIdle();
    }
    super.reactToBehavior(event, mode);
    if (event.type === 'module.changed' && this.behavior.context.module) {
      void this.setOutfit(outfitForHostModule(this.behavior.context.module)).catch(error => this.emit('error', { message: error.message }));
    }
    if (blocked || event.type === 'module.changed' || event.type === 'assistant.closed' || event.type === 'application.foreground') {
      const minimum = this.activityMapping?.minimumActivitySecondsBeforeContextSwitch ?? 0;
      this.nextAutonomousAt = Math.max(this.nextAutonomousAt, this.simulationTime + minimum);
    }
  }
  setAnimationsEnabled(value) {
    const wasEnabled = this.behavior.context.animationsEnabled;
    super.setAnimationsEnabled(value);
    if (!value) { ++this.activityRequest; if (this.activityMode && this.glass) this.playIdle(); }
    if (value && !wasEnabled && this.activityMapping) this.nextAutonomousAt = this.simulationTime + this.nextAutonomousDelay();
  }
  setReducedMotion(value) {
    const wasReduced = this.behavior.context.reducedMotion;
    super.setReducedMotion(value);
    if (value) { ++this.activityRequest; if (this.activityMode && this.glass) this.playIdle(); }
    if (!value && wasReduced && this.activityMapping) this.nextAutonomousAt = this.simulationTime + this.nextAutonomousDelay();
  }
  setVisible(visible) {
    this.visible = visible;
    if (!visible) {
      ++this.generation; ++this.requestGeneration; ++this.activityRequest;
      if (this.currentActivity) this.finishActivity(); else if (this.activityMode && this.glass) this.playIdle();
    }
    this.updateRendering();
  }
  inspect() { return { ...super.inspect(), activityCount: this.activities?.length ?? 0, assetRevision: 'R04/R05' }; }
  dispose() { this.abort?.abort(); super.dispose(); }
}
