import * as THREE from 'three';
import { ActivityScheduler } from './behavior.mjs';
import { disposeTree } from './character-runtime.mjs';
import { MasterSpecRuntime } from './master-spec-runtime.mjs';

const ASSISTANT_FACE = {
  idle: ['happy', 'Smile'], observing: ['open', 'SmallSmile'], thinking: ['thinking', 'Neutral'],
  responding: ['open', 'Speak'], concerned: ['concerned', 'Neutral'],
};
const ACTIVITY_MOUTH = { happy: 'Smile', thinking: 'Neutral', sleepy: 'SmallSmile' };

/** The R04 body and an independent, authored prop track for each activity binding. */
export class ReferenceMvpRuntime extends MasterSpecRuntime {
  constructor(options) {
    super(options);
    this.manifestPath = options.manifestPath ?? 'ActivityDefinitions/reference_mvp_r05.json';
  }

  async init() {
    const manifest = await this.json(this.manifestPath);
    if (this.disposed) return this;
    this.masterAsset = manifest.masterAsset;
    this.expression = this.expression ?? 'animation';
    this.cameraView ??= 'activity';
    const rig = await this.loadMaster();
    if (manifest.rigContract !== rig.userData.rigContract || manifest.appearanceRevision !== rig.userData.appearanceRevision) {
      throw new Error('The activity assets and master use different reference revisions.');
    }
    this.activities = manifest.activities;
    this.activityViews = manifest.timeline;
    this.outfitOptions = manifest.outfitRevision === 'R05'
      ? [{ id: 'plain', label: 'Plain R04', path: null }, ...manifest.outfits]
      : manifest.outfits;
    this.propDefinitions = new Map(manifest.props.map(prop => [prop.id, prop]));
    this.outfitDefinitions = new Map(this.outfitOptions.map(outfit => [outfit.id, outfit]));
    this.propDrivers = new Map(manifest.propDrivers.map(name => {
      const driver = new THREE.Group();
      driver.name = name;
      this.character.add(driver);
      return [name, driver];
    }));
    this.character.updateMatrixWorld(true);
    const worldToCharacter = this.character.matrixWorld.clone().invert();
    this.socketCarriers = new Map();
    for (const name of new Set(this.activities.flatMap(activity => activity.requiredSockets))) {
      const socket = this.bones.get(name);
      if (!socket) throw new Error(`Missing reference socket ${name}`);
      const carrier = new THREE.Group();
      carrier.matrixAutoUpdate = false;
      // Track values are relative to displacement from the socket's approved rest transform.
      carrier.matrix.multiplyMatrices(worldToCharacter, socket.matrixWorld).invert();
      socket.add(carrier);
      this.socketCarriers.set(name, carrier);
    }
    this.finishAtLoopBoundary = true;
    this.scheduler = new ActivityScheduler(this.activities, manifest.moduleMapping, this.random);
    this.nextAmbient = 45;
    this.playIdle();
    await this.setOutfit(manifest.defaultOutfit ?? 'casual');
    this.emit('ready', { stage: 'reference-mvp', appearanceRevision: manifest.appearanceRevision, outfitRevision: manifest.outfitRevision,
      activities: this.activities.length, nominalHeightMeters: .25 });
    this.updateRendering();
    return this;
  }

  async startActivity(id, options) {
    if (this.disposed || (!options?.force && (this.paused || !this.canRender()))) return false;
    return super.startActivity(id, options);
  }

  playActivityClip(name, loop) {
    // The track ends match across the authored phases; blending would move a held prop off its contact.
    this.playClip(name, loop, 0);
    if (this.phase === 'entry') this.updateCameraView();
    this.renderOnce();
  }

  playIdle() {
    this.playClip('MASTER_Neutral', true, 0);
  }

  finishActivity() {
    super.finishActivity();
    this.updateCameraView();
    this.renderOnce();
  }

  async prepareProps(activity, generation) {
    const staged = await this.loadActivityProps(activity, generation);
    if (!staged) return false;
    try {
      for (const item of staged) {
        const { definition, root } = item;
        item.driver = this.propDrivers.get(definition.driver);
        item.carrier = definition.space === 'socket' ? this.socketCarriers.get(definition.socket) : this.character;
        item.parts = (definition.parts ?? []).map(({ node, driver }) => ({
          mesh: root.getObjectByName(node), driver: this.propDrivers.get(driver),
        }));
        if (!item.driver || !item.carrier || item.parts.some(part => !part.mesh || !part.driver)) {
          throw new Error(`Missing prop track or mesh for ${definition.id}`);
        }
      }
    } catch (error) {
      for (const { root } of staged) disposeTree(root);
      throw error;
    }
    this.clearProps();
    for (const { definition, root, driver, carrier, parts } of staged) {
      const group = new THREE.Group();
      group.name = definition.instanceId;
      group.userData = { propId: definition.id, socket: definition.socket, space: definition.space };
      group.add(root);
      carrier.add(driver);
      driver.add(group);
      for (const part of parts) {
        carrier.add(part.driver);
        part.driver.add(part.mesh);
      }
      group.boundParts = parts.map(part => part.mesh);
      this.props.push(group);
    }
    return true;
  }

  clearProps() {
    for (const prop of this.props) {
      for (const mesh of prop.boundParts) prop.add(mesh);
    }
    super.clearProps();
  }

  reactToBehavior(event) {
    const { assistantOpen, criticalInteraction } = this.behavior.context;
    const assistantEvent = assistantOpen && event.type.startsWith('assistant.');
    if (assistantEvent || (event.type === 'user.interaction' && criticalInteraction)) {
      ++this.generation;
      ++this.requestGeneration;
      if (this.currentActivity) this.finishActivity();
    }
  }

  applyExpression() {
    const activity = this.currentActivity;
    const [expression, mouth] = this.expression === 'animation'
      ? activity ? [activity.expression, ACTIVITY_MOUTH[activity.expression] ?? 'SmallSmile'] : ASSISTANT_FACE[this.behavior.mode]
      : [this.expression, 'Smile'];
    super.applyExpression(expression, this.mouthExpression ?? mouth);
  }

  view(name) {
    this.cameraView = name;
    this.updateCameraView();
    this.renderOnce();
  }

  updateCameraView() {
    if (this.cameraView !== 'activity') {
      super.view(this.cameraView);
      return;
    }
    const view = this.activityViews?.[this.currentActivity?.id]?.view;
    if (!view) {
      super.view('reference_three_quarter');
      return;
    }
    const [x, y, z] = view.target;
    const distance = view.span / (2 * Math.tan(this.camera.fov * Math.PI / 360) * Math.min(1, this.camera.aspect));
    this.camera.position.fromArray(view.direction).multiplyScalar(distance + .02);
    this.camera.position.x += x;
    this.camera.position.y += y;
    this.camera.position.z += z;
    this.camera.lookAt(x, y, z);
  }

  resize() {
    super.resize();
    if (this.cameraView === 'activity' && this.currentActivity) {
      this.updateCameraView();
      this.renderOnce();
    }
  }
}
