import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { BehaviorController, ActivityScheduler } from './behavior.mjs';
import { GlassRipple } from './effects.mjs';

const QUALITY = { low: { fps: 24, dpr: 1 }, medium: { fps: 30, dpr: 1.5 }, high: { fps: 60, dpr: 2 } };
const REACTIONS = { idle: 'IDLE_Default', observing: 'INTERACTION_LookUser', thinking: 'EMOTION_Thinking', responding: 'INTERACTION_Greeting', concerned: 'EMOTION_Confused' };

export function disposeTree(root) {
  const geometries = new Set();
  const materials = new Set();
  root.traverse(object => {
    if (object.geometry) geometries.add(object.geometry);
    for (const mat of Array.isArray(object.material) ? object.material : [object.material]) if (mat) materials.add(mat);
  });
  for (const geometry of geometries) geometry.dispose();
  for (const mat of materials) {
    for (const value of Object.values(mat)) if (value?.isTexture) value.dispose();
    mat.dispose();
  }
}

export class CompanionRuntime extends EventTarget {
  constructor({ canvas, assetBase, quality = 'medium', transparent = false, ambient = true, random = Math.random, masterAsset = 'Character/Export/companion_master.glb', rippleOptions }) {
    super();
    if (!canvas || !assetBase) throw new TypeError('canvas and assetBase are required');
    this.canvas = canvas;
    this.base = new URL(assetBase.endsWith('/') ? assetBase : assetBase + '/', document.baseURI);
    this.masterAsset = masterAsset;
    this.quality = QUALITY[quality] ?? QUALITY.medium;
    this.behavior = new BehaviorController();
    this.random = random;
    this.ambient = ambient;
    this.clips = new Map();
    this.loadedPackages = new Map();
    this.props = [];
    this.disposed = false;
    this.visible = true;
    this.paused = false;
    this.phase = 'idle';
    this.elapsed = 0;
    this.generation = 0;
    this.requestGeneration = 0;
    this.frame = 0;
    this.lastFrame = 0;
    this.simulationTime = 0;
    this.outfit = null;
    this.outfitId = null;
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: transparent, antialias: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, this.quality.dpr));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.scene = new THREE.Scene();
    if (!transparent) this.scene.background = new THREE.Color('#dce6e5');
    this.camera = new THREE.PerspectiveCamera(32, 1, .05, 40);
    this.camera.position.set(2.4, 1.65, 4.1);
    this.camera.lookAt(0, .8, 0);
    this.scene.add(new THREE.HemisphereLight(0xf7ffff, 0x495851, 2.2));
    const key = new THREE.DirectionalLight(0xffffff, 3.8);
    key.position.set(-3, 5, 5);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xb1e7ed, 2.5);
    rim.position.set(3, 3, -3);
    this.scene.add(rim);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.environment = pmrem.fromScene(room);
    this.scene.environment = this.environment.texture;
    room.dispose();
    pmrem.dispose();
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = shadowCanvas.height = 128;
    const ctx = shadowCanvas.getContext('2d');
    const gradient = ctx.createRadialGradient(64,64,5,64,64,64);
    gradient.addColorStop(0, 'rgba(28,48,45,.25)');
    gradient.addColorStop(1, 'rgba(28,48,45,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0,0,128,128);
    const texture = new THREE.CanvasTexture(shadowCanvas);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.5,1.1), new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }));
    shadow.rotation.x = -Math.PI/2;
    shadow.position.y = -.005;
    this.scene.add(shadow);
    this.stage = new THREE.Group();
    this.scene.add(this.stage);
    this.ripple = new GlassRipple(this.scene, rippleOptions);
    this.loader = new GLTFLoader();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement ?? canvas);
    this.intersectionObserver = new IntersectionObserver(entries => {
      this.visible = entries[0]?.isIntersecting ?? true;
      this.updateRendering();
    });
    this.intersectionObserver.observe(canvas);
    this.onVisibility = () => this.updateRendering();
    document.addEventListener('visibilitychange', this.onVisibility);
    this.motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
    this.onMotion = () => this.setReducedMotion(this.motionQuery.matches);
    this.motionQuery.addEventListener('change', this.onMotion);
    this.behavior.context.reducedMotion = this.motionQuery.matches;
    this.onContextLost = event => { event.preventDefault(); this.paused = true; this.updateRendering(); this.emit('error', { message: '3D graphics were interrupted. Reload the preview to restore the character.' }); };
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    this.resize();
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  url(path) { return new URL(path, this.base).href; }
  async json(path) {
    const response = await fetch(this.url(path));
    if (!response.ok) throw new Error(`Could not load ${path} (${response.status})`);
    return response.json();
  }
  async load(path) {
    const result = await this.loader.loadAsync(this.url(path));
    if (this.disposed) { disposeTree(result.scene); throw new Error('Companion was disposed while loading'); }
    return result;
  }

  async init() {
    const results = await Promise.allSettled([
      this.load(this.masterAsset), this.json('ActivityDefinitions/activities.json'),
      this.json('ActivityDefinitions/props.json'), this.json('ActivityDefinitions/outfits.json'), this.json('ActivityDefinitions/module_mapping.json'), this.json('ActivityDefinitions/attachment_profiles.json'),
    ]);
    const failed = results.find(result => result.status === 'rejected');
    if (failed) { if (results[0].status === 'fulfilled') disposeTree(results[0].value.scene); throw failed.reason; }
    const [master, catalog, props, outfits, mapping, attachments] = results.map(result => result.value);
    if (this.disposed) { disposeTree(master.scene); return; }
    this.character = master.scene;
    this.scene.add(this.character);
    this.mixer = new THREE.AnimationMixer(this.character);
    this.bones = new Map();
    this.character.traverse(object => { if (object.isBone) this.bones.set(object.name, object); });
    this.character.updateMatrixWorld(true);
    this.socketBases = new Map();
    for (const [name, bone] of this.bones) if (name.startsWith('socket_')) this.socketBases.set(name, bone.getWorldQuaternion(new THREE.Quaternion()).invert());
    this.addClips(master.animations);
    this.activities = catalog.activities;
    this.propDefinitions = new Map(props.props.map(prop => [prop.id, prop]));
    this.outfitDefinitions = new Map(outfits.outfits.map(outfit => [outfit.id, outfit]));
    this.attachmentProfiles = attachments;
    this.scheduler = new ActivityScheduler(this.activities, mapping, this.random);
    this.nextAmbient = 45;
    this.playClip('IDLE_Default', true);
    await this.setOutfit('casual');
    this.emit('ready', { activities: this.activities.length, clips: this.clips.size });
    this.updateRendering();
    return this;
  }

  addClips(clips) { for (const clip of clips) this.clips.set(clip.name, clip); }
  async loadPackage(path) {
    if (!this.loadedPackages.has(path)) this.loadedPackages.set(path, this.load(path).then(result => {
      this.addClips(result.animations);
      disposeTree(result.scene);
    }).catch(error => { this.loadedPackages.delete(path); throw error; }));
    return this.loadedPackages.get(path);
  }

  playClip(name, loop = false, blend = .22) {
    const clip = this.clips.get(name);
    if (!clip) throw new Error(`Missing animation ${name}`);
    if (this.active?.getClip() === clip && this.active.isRunning()) return;
    const action = this.mixer.clipAction(clip);
    action.reset().setEffectiveWeight(1).setEffectiveTimeScale(1);
    action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    action.clampWhenFinished = !loop;
    action.play();
    if (!blend) {
      if (this.active !== action) this.active?.stop();
      for (const item of this.retiredActions ?? []) {
        if (item.action !== action) item.action.stop();
      }
      this.retiredActions = [];
      this.mixer.update(0);
    } else if (this.active && this.active !== action) {
      this.active.crossFadeTo(action, blend, false);
      this.retiredActions ??= [];
      this.retiredActions.push({ action:this.active,seconds:blend+.02 });
      this.retiredActions = this.retiredActions.filter(item => item.action !== action);
    }
    else action.fadeIn(blend);
    this.active = action;
    this.emit('clip', { name, phase: this.phase });
  }

  playActivityClip(name, loop) { this.playClip(name, loop); }
  playIdle() { this.playClip(REACTIONS[this.behavior.mode] ?? 'IDLE_Default', true); }

  async setOutfit(id, activityGeneration = null) {
    const definition = this.outfitDefinitions.get(id);
    if (!definition) throw new Error(`Unknown outfit ${id}`);
    const generation = this.outfitGeneration = (this.outfitGeneration ?? 0) + 1;
    if (id === this.outfitId) return;
    const result = definition.path === null ? null : await this.load(definition.path);
    if (this.disposed || generation !== this.outfitGeneration || (activityGeneration !== null && activityGeneration !== this.generation)) {
      if (result) disposeTree(result.scene);
      return;
    }
    const meshes = [];
    result?.scene.traverse(object => { if (object.isSkinnedMesh) meshes.push(object); });
    const group = result ? new THREE.Group() : null;
    if (group) group.name = `ActiveOutfit_${id}`;
    const sharedBones = meshes.map(mesh => mesh.skeleton.bones.map(bone => this.bones.get(bone.name)));
    if (result && (!meshes.length || sharedBones.some(bones => bones.includes(undefined)))) {
      result.scene.traverse(object => object.skeleton?.dispose());
      disposeTree(result.scene);
      throw new Error(`Outfit skeleton mismatch: ${id}`);
    }
    for (const [index, mesh] of meshes.entries()) {
      const original = mesh.skeleton;
      const sharedSkeleton = new THREE.Skeleton(sharedBones[index], original.boneInverses.map(matrix => matrix.clone()));
      mesh.removeFromParent();
      mesh.bind(sharedSkeleton, mesh.bindMatrix);
      group.add(mesh);
      original.dispose();
    }
    if (this.outfit) { this.outfit.traverse(object => object.skeleton?.dispose()); this.outfit.removeFromParent(); disposeTree(this.outfit); }
    if (group) this.scene.add(group);
    this.outfit = group;
    this.outfitId = id;
    if (result) disposeTree(result.scene);
    this.emit('outfit', { id });
    this.renderOnce();
  }

  clearProps() {
    for (const prop of this.props) { prop.removeFromParent(); disposeTree(prop); }
    this.props = [];
  }

  async loadActivityProps(activity, generation) {
    const settled = await Promise.allSettled(activity.props.map(async definition => {
      const prop = this.propDefinitions.get(definition.id);
      if (!prop) throw new Error(`Unknown prop ${definition.id}`);
      const result = await this.load(prop.path);
      return { definition, root: result.scene };
    }));
    const staged = settled.filter(result => result.status === 'fulfilled').map(result => result.value);
    const failed = settled.find(result => result.status === 'rejected');
    if (failed) { for (const { root } of staged) disposeTree(root); throw failed.reason; }
    if (generation !== this.generation || this.disposed) { for (const { root } of staged) disposeTree(root); return null; }
    return staged;
  }

  async prepareProps(activity, generation) {
    const staged = await this.loadActivityProps(activity, generation);
    if (!staged) return false;
    this.clearProps();
    for (const { definition, root } of staged) {
      const group = new THREE.Group();
      group.name = definition.instanceId;
      group.add(root);
      if (definition.socket === 'environment') {
        this.stage.add(group);
        const offset = this.attachmentProfiles.stagePositions[definition.id] ?? this.attachmentProfiles.defaultStagePosition;
        group.position.fromArray(offset);
      } else {
        const name = 'socket_' + definition.socket.replaceAll('.', '_');
        const socket = this.bones.get(name);
        if (!socket) throw new Error(`Missing attachment ${name}`);
        socket.add(group);
        group.quaternion.copy(this.socketBases.get(name));
        const grip = this.attachmentProfiles.gripOffsets[definition.id];
        if (grip?.socketOffset) group.position.fromArray(grip.socketOffset);
        if (grip?.meshOffset) root.position.fromArray(grip.meshOffset);
      }
      group.userData.propId = definition.id;
      group.userData.socket = definition.socket;
      this.props.push(group);
    }
    return true;
  }

  async startActivity(id, { force = false } = {}) {
    if (!force && (this.behavior.context.assistantOpen || this.behavior.context.criticalInteraction || this.behavior.context.reducedMotion || !this.behavior.context.animationsEnabled)) return false;
    const activity = this.activities.find(entry => entry.id === id);
    if (!activity) throw new Error(`Unknown activity ${id}`);
    const request = ++this.requestGeneration;
    if (this.currentActivity) { await this.returnToIdle(); }
    if (this.disposed || request !== this.requestGeneration) return false;
    const generation = ++this.generation;
    this.emit('loading', { id });
    try {
      await this.loadPackage(activity.animation.package);
      if (generation !== this.generation) return false;
      await this.setOutfit(activity.outfit, generation);
      if (generation !== this.generation) return false;
      if (!await this.prepareProps(activity, generation)) return false;
      this.currentActivity = activity;
      this.phase = 'entry';
      this.elapsed = 0;
      this.cycles = 0;
      this.stopRequested = false;
      this.playActivityClip(activity.animation.entry, false);
      this.scheduler.record(activity, this.simulationTime);
      this.emit('activity', { id, name: activity.name, phase: this.phase });
      this.updateRendering();
      return true;
    } catch (error) {
      if (generation === this.generation) { this.clearProps(); this.currentActivity = null; this.phase = 'idle'; this.playIdle(); }
      this.emit('error', { message: error.message });
      throw error;
    }
  }

  returnToIdle() {
    if (!this.currentActivity) { ++this.generation; return Promise.resolve(); }
    this.stopRequested = true;
    if (this.phase === 'loop' && !this.finishAtLoopBoundary) {
      this.phase = 'completion'; this.elapsed = 0; this.playActivityClip(this.currentActivity.animation.completion, false);
    }
    return new Promise(resolve => {
      const listener = () => { this.removeEventListener('idle', listener); resolve(); };
      this.addEventListener('idle', listener);
      if (!this.canAnimate()) { this.finishActivity(); }
    });
  }

  finishActivity() {
    const previous = this.currentActivity;
    this.currentActivity = null;
    this.phase = 'idle';
    this.elapsed = 0;
    this.clearProps();
    this.playIdle();
    this.nextAmbient = this.simulationTime + 35 + this.random()*40;
    this.emit('idle', { previous: previous?.id });
  }

  step(dt) {
    this.simulationTime += dt;
    this.mixer?.update(dt);
    if (this.reactionRemaining) {
      this.reactionRemaining=Math.max(0,this.reactionRemaining-dt);
      if (!this.reactionRemaining && !this.currentActivity) this.playClip(REACTIONS[this.behavior.mode] ?? 'IDLE_Default',true);
    }
    if (this.currentActivity) {
      this.elapsed += dt;
      const activity = this.currentActivity;
      const durations = { entry: activity.animation.entryDurationSeconds, loop: activity.animation.loopDurationSeconds, completion: activity.animation.completionDurationSeconds, exit: activity.animation.exitDurationSeconds };
      if (this.elapsed >= durations[this.phase]) {
        this.elapsed = 0;
        if (this.phase === 'entry') this.phase = this.stopRequested ? 'completion' : 'loop';
        else if (this.phase === 'loop') { this.cycles++; if (this.stopRequested || this.cycles >= activity.loop.minCycles) this.phase = 'completion'; }
        else if (this.phase === 'completion') this.phase = 'exit';
        else { this.finishActivity(); return; }
        const name = { entry: activity.animation.entry, loop: activity.animation.loop, completion: activity.animation.completion, exit: activity.animation.exit }[this.phase];
        this.playActivityClip(name, this.phase === 'loop');
        this.emit('activity', { id: activity.id, name: activity.name, phase: this.phase });
      }
    } else if (this.ambient && this.simulationTime >= this.nextAmbient) {
      this.nextAmbient = this.simulationTime + 35;
      const candidate = this.scheduler.select(this.behavior.context, this.simulationTime);
      if (candidate) this.startActivity(candidate.id).catch(() => {});
    }
    this.applyExpression();
    this.ripple.update(dt);
    if (this.retiredActions) this.retiredActions = this.retiredActions.filter(item => { item.seconds -= dt; if (item.seconds > 0) return true; item.action.stop(); return false; });
  }

  dispatch(event) {
    const mode = this.behavior.dispatch(event, this.simulationTime);
    this.reactToBehavior(event, mode);
    this.updateRendering();
    this.emit('behavior', { mode, context: { ...this.behavior.context } });
  }

  reactToBehavior(event, mode) {
    const assistantEvent = event.type.startsWith('assistant.') && (event.type !== 'assistant.suggestion_available' || this.behavior.context.assistantOpen);
    if (assistantEvent || (event.type === 'user.interaction' && this.behavior.context.criticalInteraction)) {
      ++this.generation;
      ++this.requestGeneration;
      if (this.currentActivity) this.returnToIdle().then(() => { if (!this.disposed) this.playClip(REACTIONS[this.behavior.mode] ?? 'IDLE_Default', true); }).catch(error => this.emit('error',{message:error.message}));
      else if (this.mixer) this.playClip(REACTIONS[mode] ?? 'IDLE_Default', true);
    }
  }

  setExpression(name) { this.expression = name; this.renderOnce(); }
  applyExpression() {
    if (!this.expression || this.expression === 'animation') return;
    const scales = { calm:[1,1], happy:[1.08,.60], thinking:[.88,.76], curious:[1.02,1.12], sleepy:[1.08,.12], surprised:[1.2,1.3], concerned:[.92,.72] };
    const [x,y] = scales[this.expression] ?? [1,1];
    const blink = this.canAnimate() ? Math.max(0,1-Math.abs(this.simulationTime%4-2.8)/.1) : 0;
    for (const side of ['L','R']) this.bones.get('eye_'+side)?.scale.set(x,Math.max(.06,y*(1-blink*.94)),1);
  }
  setReducedMotion(value) { this.behavior.context.reducedMotion = Boolean(value); if (value) { ++this.generation; ++this.requestGeneration; this.ripple.clear(); } if (value && this.currentActivity) this.finishActivity(); this.updateRendering(); }
  setAnimationsEnabled(value) { this.behavior.context.animationsEnabled = Boolean(value); if (!value) { ++this.generation; ++this.requestGeneration; } if (!value && this.currentActivity) this.finishActivity(); this.updateRendering(); }
  setPaused(value) { this.paused = Boolean(value); this.updateRendering(); }
  tapGlass() {
    if (!this.clips.has('INTERACTION_GlassTap') || !this.canAnimate() || this.behavior.context.assistantOpen || this.currentActivity) return false;
    this.playClip('INTERACTION_GlassTap',false);
    const position = new THREE.Vector3(-.08,.72,.50);
    const started = this.ripple.tap(position,this.camera,true);
    this.reactionRemaining=2;
    return started;
  }
  canRender() { return !this.disposed && this.visible && !document.hidden && !this.behavior.context.background; }
  canAnimate() { return this.canRender() && !this.paused && !this.behavior.context.reducedMotion && this.behavior.context.animationsEnabled && !this.behavior.context.criticalInteraction; }

  updateRendering() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.lastFrame = 0;
    if (!this.mixer || !this.canRender()) return;
    if (!this.canAnimate()) { this.renderOnce(); return; }
    this.frame = requestAnimationFrame(time => this.tick(time));
  }
  tick(time) {
    if (!this.canAnimate()) return;
    const frameDuration = 1000/this.quality.fps;
    if (!this.lastFrame) this.lastFrame = time;
    if (time-this.lastFrame >= frameDuration-.5) {
      const dt = Math.min(.10,(time-this.lastFrame)/1000);
      this.lastFrame = time;
      this.step(dt);
      this.renderer.render(this.scene,this.camera);
    }
    this.frame = requestAnimationFrame(next => this.tick(next));
  }
  renderOnce() { if (this.canRender()) { this.applyExpression(); this.renderer.render(this.scene,this.camera); } }
  resize() {
    if (this.disposed) return;
    const rect = this.canvas.parentElement?.getBoundingClientRect() ?? this.canvas.getBoundingClientRect();
    const width = Math.max(1,rect.width), height = Math.max(1,rect.height);
    this.renderer.setSize(width,height,false);
    this.camera.aspect = width/height;
    this.camera.updateProjectionMatrix();
    this.renderOnce();
  }
  view(name) {
    const positions = { front:[0,1.0,4.1], back:[0,1.0,-4.1], left:[4.1,1.0,0], right:[-4.1,1.0,0], three_quarter:[2.4,1.65,4.1], face:[.5,1.42,2.2] };
    this.camera.position.fromArray(positions[name] ?? positions.three_quarter);
    this.camera.lookAt(0,name === 'face' ? 1.23 : .8,0);
    this.renderOnce();
  }
  inspect() {
    return { phase:this.phase, activity:this.currentActivity?.id ?? null, outfit:this.outfitId, clips:this.clips.size, bones:this.bones?.size ?? 0, attachedProps:this.props.map(prop=>({id:prop.userData.propId,socket:prop.userData.socket})), rendering:this.canAnimate(), drawCalls:this.renderer.info.render.calls, triangles:this.renderer.info.render.triangles, memory:{...this.renderer.info.memory}, mode:this.behavior.mode, context:{...this.behavior.context} };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    ++this.generation;
    ++this.requestGeneration;
    ++this.outfitGeneration;
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.intersectionObserver.disconnect();
    document.removeEventListener('visibilitychange',this.onVisibility);
    this.motionQuery.removeEventListener('change',this.onMotion);
    this.canvas.removeEventListener('webglcontextlost',this.onContextLost);
    this.mixer?.stopAllAction();
    if (this.character) this.mixer?.uncacheRoot(this.character);
    this.scene.traverse(object => object.skeleton?.dispose());
    disposeTree(this.scene);
    this.environment.dispose();
    this.renderer.dispose();
    this.emit('idle',{disposed:true});
    this.scene.clear();
  }
}
