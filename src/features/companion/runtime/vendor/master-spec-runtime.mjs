import * as THREE from 'three';
import { CompanionRuntime, disposeTree } from './character-runtime.mjs';

const ASSISTANT_FACES = {
  idle: ['happy', 'Smile'],
  observing: ['open', 'SmallSmile'],
  thinking: ['thinking', 'Neutral'],
  responding: ['open', 'Speak'],
  concerned: ['concerned', 'Neutral'],
};

/** Render the canonical metric master using its own clips and facial targets. */
export class MasterSpecRuntime extends CompanionRuntime {
  async init() {
    this.ambient = false;
    const rig = await this.loadMaster();
    this.emit('ready', { stage: 'master-spec-preproduction', identityVersion: rig.userData.identityVersion,
      nominalHeightMeters: .25, clips: this.clips.size });
    this.updateRendering();
    return this;
  }

  async loadMaster() {
    this.masterPreviewAsset = this.masterAsset;
    const asset = await this.load(this.masterPreviewAsset);
    const rig = asset.scene.getObjectByName('KY_Rig');
    if (rig?.userData.rigContract !== 'KY_Master250/1.0') {
      disposeTree(asset.scene);
      throw new Error('This GLB does not contain the canonical KhanehYar 250 mm rig.');
    }
    this.character = asset.scene;
    this.scene.add(this.character);
    this.mixer = new THREE.AnimationMixer(this.character);
    this.addClips(asset.animations);
    this.bones = new Map();
    this.faceMeshes = [];
    this.eyeOverrides = new Map();
    this.gaze = { x: 0, y: 0 };
    this.character.traverse(object => {
      if (object.isBone) this.bones.set(object.name, object);
      if (object.morphTargetDictionary) this.faceMeshes.push(object);
      for (const mat of Array.isArray(object.material) ? object.material : [object.material]) {
        if (mat?.name?.startsWith('KYM_Cyan')) mat.toneMapped = false;
      }
    });
    this.activities = [];
    this.expression ??= 'happy';
    this.camera.near = .003;
    this.camera.updateProjectionMatrix();
    this.renderer.toneMappingExposure = .92;
    for (const object of this.scene.children) {
      if (object.isMesh && object.geometry.type === 'PlaneGeometry') object.scale.setScalar(.18);
    }
    this.view('three_quarter');
    return rig;
  }

  reactToBehavior(event, mode) {
    if (!event.type.startsWith('assistant.')) return;
    const requiresOpen = event.type === 'assistant.suggestion_available' || event.type === 'assistant.error';
    if (requiresOpen && !this.behavior.context.assistantOpen) return;
    [this.expression, this.mouthExpression] = ASSISTANT_FACES[mode];
  }

  applyExpression(expression = this.expression, mouth = this.mouthExpression ?? 'Smile') {
    const modes = { calm: 'Open', open: 'Open', happy: 'Happy', curious: 'Open', thinking: 'HalfClosed',
      sleepy: 'Closed', closed: 'Closed', surprised: 'Surprised', focused: 'Focused', concerned: 'Focused', half_closed: 'HalfClosed' };
    const blink = this.canAnimate() && expression !== 'sleepy'
      ? Math.max(0, 1 - Math.abs(this.simulationTime % 4.3 - 3.1) / .115) : 0;
    for (const mesh of this.faceMeshes ?? []) {
      const targets = mesh.morphTargetDictionary;
      for (const index of Object.values(targets)) mesh.morphTargetInfluences[index] = 0;
      const set = (name, value) => { if (targets[name] !== undefined) mesh.morphTargetInfluences[targets[name]] = value; };
      if (mesh.name.startsWith('Mouth')) {
        set(mouth, 1);
      } else {
        const side = mesh.name.endsWith('R') ? 'R' : 'L';
        const mode = this.eyeOverrides?.get(side) ?? modes[expression] ?? 'Happy';
        set(mode, 1 - blink);
        set('Blink', blink);
        set(this.gaze?.x < 0 ? 'LookLeft' : 'LookRight', Math.abs(this.gaze?.x ?? 0));
        set(this.gaze?.y < 0 ? 'LookDown' : 'LookUp', Math.abs(this.gaze?.y ?? 0));
      }
    }
  }

  setEyeExpression(side, target) {
    if (!['L', 'R'].includes(side)) throw new TypeError('Eye side must be L or R');
    this.eyeOverrides.set(side, target);
    this.renderOnce();
  }

  look(x, y) {
    this.gaze = { x: Math.max(-1, Math.min(1, x)), y: Math.max(-1, Math.min(1, y)) };
    this.renderOnce();
  }

  setMouthExpression(target) {
    this.mouthExpression = target;
    this.renderOnce();
  }

  previewMotion(name) {
    this.mixer.stopAllAction();
    const clip = this.clips.get(name);
    if (!clip) throw new Error(`Master clip is missing: ${name}`);
    const action = this.mixer.clipAction(clip);
    action.reset().play();
    this.previewClip = name;
    this.mixer.update(0);
    this.renderOnce();
    this.updateRendering();
    return true;
  }

  view(name) {
    const views = {
      three_quarter: [[.40, .29, .76], [0, .125, 0]],
      reference_three_quarter: [[-.43, .26, .78], [-.007, .126, .005]],
      front: [[0, .14, .78], [0, .125, 0]],
      back: [[0, .14, -.78], [0, .125, 0]],
      left: [[.78, .14, 0], [0, .125, 0]],
      right: [[-.78, .14, 0], [0, .125, 0]],
      face: [[.07, .225, .45], [0, .191, .005]],
      arm_detail: [[-.20, .13, .34], [-.052, .096, .002]],
      hand_detail: [[-.125, .077, .15], [-.054, .058, .003]],
      legs_detail: [[.10, .075, .25], [0, .036, .005]],
    };
    const [position, target] = views[name] ?? views.three_quarter;
    this.camera.position.fromArray(position);
    this.camera.lookAt(...target);
    this.renderOnce();
  }
}
