import * as THREE from 'three';
import { MasterSpecRuntime } from './master-spec-runtime.mjs';

const MANIFEST = 'ActivityDefinitions/reference_core_r04.json';
const FLOOR_PLANE = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
const BLEND_SECONDS = .18;
const RETURN_SPEED = 1.35;
const REACTIONS = new Set(['observing', 'thinking', 'responding', 'concerned']);

/** Companion-only review of the R04 core actions and their authored cues. */
export class ReferenceCoreRuntime extends MasterSpecRuntime {
  constructor(options) {
    super({ ...options, ambient: false, rippleOptions: { innerRadius: .945, toneMapped: false } });
  }

  async init() {
    this.core = await this.json(MANIFEST);
    if (this.disposed) return this;
    this.masterAsset = this.core.masterAsset;
    this.expression = 'animation';
    const [rig] = await Promise.all([
      this.loadMaster(),
      this.loadPackage(this.core.animationPackage),
    ]);
    if (rig.userData.appearanceRevision !== this.core.appearanceRevision || rig.userData.rigContract !== this.core.rigContract) {
      throw new Error('The core motions and character use different reference revisions.');
    }
    if (this.disposed) return this;
    this.createGlass();
    this.cameraView = 'scene';
    this.switchMotion('idle', true);
    if (this.isMobileTap()) this.findScreenTapAnchor();
    this.emit('ready', { stage: 'reference-core', appearanceRevision: this.core.appearanceRevision,
      motions: this.core.previews.length, nominalHeightMeters: .25 });
    this.updateRendering();
    return this;
  }

  createGlass() {
    const { fixtureCenter, fixtureRotation, fixtureSize, contactPoint, normal } = this.core.tap;
    const pane = new THREE.PlaneGeometry(...fixtureSize);
    const surface = new THREE.Mesh(pane, new THREE.MeshBasicMaterial({
      color: 0xb6e0e7, opacity: .15, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    }));
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(pane), new THREE.LineBasicMaterial({
      color: 0x5d9ba8, opacity: .36, transparent: true, depthWrite: false, toneMapped: false,
    }));
    this.glass = new THREE.Group();
    this.glass.name = 'R04 glass contact pane';
    this.glass.position.fromArray(fixtureCenter);
    this.glass.quaternion.fromArray(fixtureRotation);
    this.glass.add(surface, edge);
    this.glass.visible = !this.isMobileTap();
    this.scene.add(this.glass);
    this.impact = new THREE.Vector3().fromArray(contactPoint);
    this.rippleCenter = this.impact.clone().addScaledVector(new THREE.Vector3().fromArray(normal), .00012);
    this.pulseCenter = new THREE.Vector3().fromArray(this.core.attention.point);
    this.screenTapElement = document.querySelector('#screen-tap-ripple');
    this.onScreenTapAnimationEnd = event => {
      if (event.target === this.screenTapElement && event.animationName === 'screen-tap-expand') this.clearScreenTapEffect();
    };
    this.screenTapElement?.addEventListener('animationend', this.onScreenTapAnimationEnd);
  }

  isMobileTap() {
    return matchMedia('(max-width: 700px)').matches;
  }

  findScreenTapAnchor() {
    const tap = this.core.motions.tap;
    const saved = { name: this.active.getClip().name, time: this.active.time };
    this.playClip(tap.name, false, 0);
    this.active.time = this.core.tap.contactFrame / this.core.fps;
    this.mixer.update(0);
    this.character.updateMatrixWorld(true);

    const point = new THREE.Vector3();
    let nearest = null;
    this.character.traverse(mesh => {
      if (!mesh.isSkinnedMesh) return;
      const indices = mesh.geometry.attributes.skinIndex;
      const middle = mesh.skeleton.bones.findIndex(bone => bone.name === 'finger1_mid_R');
      if (middle < 0) return;
      for (let index = 0; index < indices.count; index++) {
        if (indices.getX(index) !== middle && indices.getY(index) !== middle
          && indices.getZ(index) !== middle && indices.getW(index) !== middle) continue;
        mesh.getVertexPosition(index, point).applyMatrix4(mesh.matrixWorld);
        const error = point.distanceTo(this.impact);
        if (!nearest || error < nearest.error) nearest = { mesh, index, error };
      }
    });
    const restore = this.core.motions[this.motionId ?? 'idle'];
    this.playClip(restore.name, restore.loop, 0);
    this.active.time = saved.time;
    this.mixer.update(0);
    this.character.updateMatrixWorld(true);
    if (!nearest || nearest.error > .002) throw new Error('The mobile tap contact point could not be matched to the approved knuckle.');
    this.screenTapAnchor = nearest;
  }

  screenTapProjection(point = null) {
    if (!point && !this.screenTapAnchor) return null;
    this.character.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);
    const world = point?.clone() ?? this.screenTapAnchor.mesh.getVertexPosition(
      this.screenTapAnchor.index, new THREE.Vector3()).applyMatrix4(this.screenTapAnchor.mesh.matrixWorld);
    const cameraPoint = world.clone().applyMatrix4(this.camera.matrixWorldInverse);
    const ndc = world.clone().project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    const depth = -cameraPoint.z;
    const pixelsPerMeter = rect.height / (2 * Math.tan(this.camera.fov * Math.PI / 360) * depth);
    const style = this.core.tap.ripple;
    return {
      x: (ndc.x + 1) * rect.width / 2,
      y: (1 - ndc.y) * rect.height / 2,
      depth,
      near: this.camera.near,
      radiusPx: style.endRadius * pixelsPerMeter,
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    };
  }

  positionScreenTapEffect(projection) {
    if (!projection || !this.screenTapElement) return false;
    const { x, y, radiusPx } = projection;
    const { width, height } = projection.rect;
    const style = this.core.tap.ripple;
    const diameter = radiusPx * 2;
    if (projection.depth <= projection.near || x - radiusPx < 0 || y - radiusPx < 0
      || x + radiusPx > width || y + radiusPx > height) return false;
    const effect = this.screenTapElement;
    effect.style.left = `${x}px`;
    effect.style.top = `${y}px`;
    effect.style.width = `${diameter}px`;
    effect.style.height = `${diameter}px`;
    effect.style.setProperty('--tap-diameter', `${diameter}px`);
    effect.style.setProperty('--tap-stroke', `${radiusPx * (1 - .945)}px`);
    effect.style.setProperty('--tap-start-scale', String(style.startRadius / style.endRadius));
    effect.style.setProperty('--tap-opacity', String(style.opacity));
    effect.style.setProperty('--tap-duration', `${style.duration}s`);
    effect.style.setProperty('--tap-color', style.color);
    return true;
  }

  showScreenTap(age = 0) {
    const projection = this.screenTapProjection();
    if (!this.positionScreenTapEffect(projection)) {
      this.clearScreenTapEffect();
      return false;
    }
    this.clearScreenTapEffect();
    this.positionScreenTapEffect(projection);
    if (age > 0) this.screenTapElement.style.animationDelay = `${-age}s`;
    else this.screenTapElement.style.removeProperty('animation-delay');
    this.screenTapStartedAt = performance.now() - age * 1000;
    this.screenTapElement.classList.add('is-active');
    return true;
  }

  showStaticScreenTap(point = this.impact) {
    const projection = this.screenTapProjection(point);
    return this.showStaticScreenTapAtProjection(projection);
  }

  showStaticScreenTapAtProjection(projection) {
    if (!this.positionScreenTapEffect(projection)) return false;
    this.clearScreenTapEffect();
    this.positionScreenTapEffect(projection);
    const sequence = this.screenTapGeneration;
    this.screenTapElement.classList.add('is-static');
    this.screenTapTimer = window.setTimeout(() => {
      if (sequence === this.screenTapGeneration) this.clearScreenTapEffect();
    }, this.core.tap.ripple.duration * 1000);
    return true;
  }

  clearScreenTapEffect() {
    window.clearTimeout(this.screenTapTimer);
    this.screenTapTimer = undefined;
    this.screenTapGeneration = (this.screenTapGeneration ?? 0) + 1;
    this.screenTapElement?.classList.remove('is-active', 'is-static');
    this.screenTapElement?.style.removeProperty('animation-delay');
  }

  handleScreenTouch(event) {
    if (!this.isMobileTap()) return false;
    if (this.motionId === 'tap') {
      this.clearScreenTapEffect();
      this.requestMotion('attention');
      return true;
    }
    if (this.behavior.context.reducedMotion && this.canRender()) {
      const rect = this.canvas.getBoundingClientRect();
      const projection = this.screenTapProjection(this.impact);
      if (!projection) return false;
      projection.x = Math.min(rect.width - projection.radiusPx, Math.max(projection.radiusPx, event.clientX - rect.left));
      projection.y = Math.min(rect.height - projection.radiusPx, Math.max(projection.radiusPx, event.clientY - rect.top));
      return this.showStaticScreenTapAtProjection(projection);
    }
    return false;
  }

  playMotion(id) {
    if (!this.glass || !this.core.previews.includes(id)) return false;
    const context = this.behavior.context;
    if (id === 'tap' && this.isMobileTap()) {
      this.view('scene');
      if (context.reducedMotion && this.canRender() && !context.criticalInteraction && !context.assistantOpen) {
        return this.showStaticScreenTap(this.impact);
      }
    }
    if (id === 'sleep' && this.canRender() && !context.criticalInteraction && !context.assistantOpen
      && (context.reducedMotion || !context.animationsEnabled)) {
      this.switchMotion(id, true);
      return true;
    }
    if (!this.canAnimate() || (id !== 'idle' && context.assistantOpen)) return false;
    this.requestMotion(id);
    return true;
  }

  tapGlass() { return this.playMotion('tap'); }

  returnToIdle() {
    if (this.glass) this.requestMotion('idle');
    return Promise.resolve();
  }

  requestMotion(id) {
    const { context } = this.behavior;
    const current = this.core.motions[this.motionId];
    const seated = current.recovery?.finish === 'seated' && this.active.paused;
    if (this.motionId === id && !this.afterMotion && !seated) return;
    if (this.paused || context.reducedMotion || !context.animationsEnabled || context.criticalInteraction || context.background) {
      this.switchMotion(id, true);
      return;
    }
    if (this.afterMotion) {
      this.afterMotion = id;
      return;
    }
    if (seated && id !== this.motionId) {
      this.standFor(id);
      return;
    }
    if (this.motionId === 'sleep' && id !== 'wake-up' && this.core.motions['wake-up']) {
      this.switchMotion('wake-up', true);
      this.waitForRecovery(id);
      return;
    }
    const tap = this.motionId === 'tap';
    const recovery = tap ? { reverseBeforeFrame: this.core.tap.contactFrame } : current.recovery;
    if (recovery && !seated) {
      const { reverseBeforeFrame, interruptHoldUntilFrame } = recovery;
      const time = this.active.time * this.core.fps;
      const reverse = reverseBeforeFrame !== undefined && time < reverseBeforeFrame;
      if (interruptHoldUntilFrame !== undefined && !reverse && time < interruptHoldUntilFrame) {
        // The entire sleep hold is the same pose; skip its remaining time when interrupted.
        this.active.time = interruptHoldUntilFrame / this.core.fps;
        this.mixer.update(0);
      }
      this.active.setEffectiveTimeScale(reverse ? -RETURN_SPEED : tap ? RETURN_SPEED : 1);
      this.waitForRecovery(id);
      return;
    }
    this.switchMotion(id, seated || !this.canAnimate());
  }

  waitForRecovery(id) {
    this.afterMotion = id;
    this.ripple.clear();
    this.clearScreenTapEffect();
    this.emit('core-return', { motion: this.motionId });
  }

  standFor(id) {
    this.switchMotion('stand-up', true);
    if (id !== 'stand-up') this.waitForRecovery(id);
  }

  finishMotion() {
    const { recovery } = this.core.motions[this.motionId];
    if (recovery?.finish === 'seated') {
      if (this.afterMotion) this.standFor(this.afterMotion);
      return;
    }
    const next = this.afterMotion ?? recovery?.finish ?? 'idle';
    const holdView = Boolean(recovery && (next === 'idle' || (!this.afterMotion && next === 'sleep')));
    this.switchMotion(next, holdView, holdView);
  }

  switchMotion(id, immediate = false, keepView = false) {
    const motion = this.core.motions[id];
    // Staged pose entries and matched sleep/seat joins are sampled directly.
    const blend = !immediate && this.active && !motion.recovery?.startPose
      && id !== 'sleep' && this.motionId !== 'sleep';
    this.transition = blend ? {
      elapsed: 0,
      pose: Array.from(this.bones.values(), bone => ({ bone, startPosition: bone.position.clone(),
        startRotation: bone.quaternion.clone(), position: new THREE.Vector3(), rotation: new THREE.Quaternion() })),
      face: new Map(this.faceMeshes.map(mesh => [mesh, mesh.morphTargetInfluences.slice()])),
    } : null;
    this.motionId = id;
    if (!keepView) this.sceneView = this.motionView(motion);
    this.afterMotion = null;
    this.phase = id === 'idle' ? 'idle' : 'core';
    this.glass.visible = id === 'tap' && !this.isMobileTap();
    this.ripple.clear();
    this.clearScreenTapEffect();
    this.playClip(motion.name, motion.loop, 0);
    this.active.time = 0;
    this.mixer.update(0);
    if (blend) this.blendPose(0);
    this.updateView();
    this.renderOnce();
    this.emit('core-motion', { id, label: motion.label });
  }

  blendPose(dt) {
    if (!this.transition) return;
    const progress = Math.min(1, (this.transition.elapsed += dt) / BLEND_SECONDS);
    if (progress === 1) {
      this.transition = null;
      return;
    }
    const remaining = 1 - progress * progress * (3 - 2 * progress);
    for (const { bone, startPosition, startRotation, position, rotation } of this.transition.pose) {
      position.copy(bone.position);
      rotation.copy(bone.quaternion);
      bone.position.lerp(startPosition, remaining);
      bone.quaternion.slerp(startRotation, remaining);
    }
  }

  step(dt) {
    const previous = this.active.time;
    this.simulationTime += dt;
    // Restore the sampled values before the mixer advances: constant tracks may not write again.
    for (const { bone, position, rotation } of this.transition?.pose ?? []) {
      bone.position.copy(position);
      bone.quaternion.copy(rotation);
    }
    this.mixer.update(dt);
    this.blendPose(dt);
    this.ripple.update(dt);
    if (this.motionId === 'tap' && !this.afterMotion) {
      const time = this.core.tap.contactFrame / this.core.fps;
      if (previous < time && this.active.time >= time) {
        const mobile = this.isMobileTap();
        if (mobile) this.showScreenTap(this.active.time - time);
        else this.ripple.show(this.rippleCenter, this.glass.quaternion, this.core.tap.ripple, this.active.time - time);
        const screen = mobile ? this.screenTapProjection() : undefined;
        this.emit('core-effect', { id: 'tap', time, position: this.impact.toArray(),
          ...(screen && { screen: { x: screen.x, y: screen.y, depth: screen.depth, radiusPx: screen.radiusPx } }) });
      }
    } else if (this.motionId === 'attention') {
      const time = this.core.attention.startFrame / this.core.fps;
      if (previous < time && this.active.time >= time) {
        this.ripple.show(this.pulseCenter, FLOOR_PLANE, this.core.attention.pulse, this.active.time - time);
        this.emit('core-effect', { id: 'attention', time, position: this.pulseCenter.toArray() });
      }
    }
    if (this.active.paused && !this.core.motions[this.motionId].loop) this.finishMotion();
    this.applyExpression();
  }

  applyExpression() {
    const motion = this.core?.motions[this.motionId];
    if (!motion || this.expression !== 'animation') {
      super.applyExpression();
      return;
    }
    const { mode, context } = this.behavior;
    const staticFace = ((this.motionId === 'idle' && mode !== 'idle')
      || ((context.reducedMotion || !context.animationsEnabled) && this.motionId !== 'sleep'))
      ? this.core.reactionFaces[mode] : null;
    const frame = (this.active?.time ?? 0) * this.core.fps;
    const nextIndex = motion.face.findIndex(cue => cue.frame > frame);
    const next = nextIndex < 0 ? motion.face.at(-1) : motion.face[nextIndex];
    const previous = nextIndex > 0 ? motion.face[nextIndex - 1] : next;
    const amount = next === previous ? 0 : (frame - previous.frame) / (next.frame - previous.frame);
    const progress = (this.transition?.elapsed ?? BLEND_SECONDS) / BLEND_SECONDS;
    const blend = progress * progress * (3 - 2 * progress);
    for (const mesh of this.faceMeshes) {
      const name = mesh.name.startsWith('Mouth') ? 'mouth' : mesh.name.endsWith('R') ? 'eye_R' : 'eye_L';
      const override = name === 'mouth' ? this.mouthExpression : this.eyeOverrides.get(name.at(-1));
      const from = this.transition?.face.get(mesh);
      for (const [key, index] of Object.entries(mesh.morphTargetDictionary)) {
        const start = previous.targets[name][key] ?? 0;
        const end = next.targets[name][key] ?? 0;
        const value = override ? Number(key === override) : staticFace ? (staticFace[name][key] ?? 0) : start + amount * (end - start);
        mesh.morphTargetInfluences[index] = from ? from[index] + blend * (value - from[index]) : value;
      }
    }
  }

  reactToBehavior(event, mode) {
    if (!this.glass) return;
    const { context } = this.behavior;
    if (context.criticalInteraction || context.background) {
      this.switchMotion('idle', true);
      return;
    }
    if (!event.type.startsWith('assistant.')) return;
    if (event.type === 'assistant.closed') {
      this.requestMotion('idle');
    } else if (context.assistantOpen && REACTIONS.has(mode)) {
      if (context.reducedMotion || !context.animationsEnabled || this.paused) this.switchMotion('idle', true);
      // The reaction buttons can be below the viewport. Prepare the clip and let rendering resume it.
      else this.requestMotion(mode);
    }
  }

  setReducedMotion(value) {
    super.setReducedMotion(value);
    if (value && this.glass && this.motionId !== 'sleep') this.switchMotion('idle', true);
  }

  setAnimationsEnabled(value) {
    super.setAnimationsEnabled(value);
    if (!value && this.glass && this.motionId !== 'sleep') this.switchMotion('idle', true);
  }

  view(name) {
    if (this.isMobileTap() && this.motionId === 'tap') name = 'scene';
    if (name === 'detail' && this.isMobileTap()) name = 'scene';
    this.cameraView = name;
    if (name === 'scene' && this.core && this.motionId) this.sceneView = this.motionView(this.core.motions[this.motionId]);
    this.updateView();
    this.renderOnce();
  }

  motionView(motion) {
    return motion.view ?? (this.motionId === 'sleep' ? 'sleep' : 'scene');
  }

  updateView() {
    let key = this.cameraView;
    if (key === 'detail' && this.motionId !== 'tap') key = 'scene';
    if (key === 'scene') key = this.sceneView;
    let view = this.core?.views[key];
    if (this.isMobileTap() && this.core && (key === 'scene' || this.motionId === 'tap')) {
      // View the approved contact plane head-on so the knock reaches toward the display.
      view = { ...this.core.views.scene, direction: this.core.tap.normal.map(value => -value) };
    }
    if (!view) {
      super.view(this.cameraView);
      return;
    }
    const distance = view.span / (2 * Math.tan(this.camera.fov * Math.PI / 360) * Math.min(1, this.camera.aspect));
    const [x, y, z] = view.target;
    this.camera.position.fromArray(view.direction).multiplyScalar(distance * 1.06);
    this.camera.position.x += x;
    this.camera.position.y += y;
    this.camera.position.z += z;
    this.camera.lookAt(x, y, z);
  }

  resize() {
    super.resize();
    if (this.glass) {
      if (this.isMobileTap() && this.motionId === 'tap') this.cameraView = 'scene';
      if (this.isMobileTap() && !this.screenTapAnchor) this.findScreenTapAnchor();
      this.glass.visible = this.motionId === 'tap' && !this.isMobileTap();
      this.updateView();
      if (this.screenTapElement?.classList.contains('is-active')) {
        this.showScreenTap(Math.max(0, (performance.now() - this.screenTapStartedAt) / 1000));
      }
      this.renderOnce();
    }
  }

  dispose() {
    this.clearScreenTapEffect();
    this.screenTapElement?.removeEventListener('animationend', this.onScreenTapAnimationEnd);
    super.dispose();
  }

  inspect() {
    return { ...super.inspect(), motion: this.motionId ?? null, motionTime: this.active?.time ?? 0,
      returningFromTap: this.motionId === 'tap' && Boolean(this.afterMotion), pendingMotion: this.afterMotion ?? null,
      effectVisible: this.isMobileTap() ? Boolean(this.screenTapElement?.classList.contains('is-active')) : this.ripple.mesh.visible,
      mobileScreenTap: this.isMobileTap(), screenTapPoint: this.screenTapProjection() };
  }
}
