import * as THREE from 'three';

const DEFAULT_RIPPLE = { startRadius: .015, endRadius: .175, duration: .65, opacity: .18, color: 0xb5e7e3 };

/** A bounded ring that stays in its authored plane. */
export class GlassRipple {
  constructor(scene, { innerRadius = .85, toneMapped = true } = {}) {
    this.age = Infinity;
    this.mesh = new THREE.Mesh(new THREE.RingGeometry(innerRadius, 1, 64), new THREE.MeshBasicMaterial({
      color: DEFAULT_RIPPLE.color, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped,
    }));
    this.mesh.visible = false;
    this.mesh.renderOrder = 20;
    scene.add(this.mesh);
  }
  tap(position, camera, enabled) {
    if (!enabled) return false;
    this.show(position, camera.quaternion);
    return true;
  }
  show(position, rotation, style = DEFAULT_RIPPLE, age = 0) {
    this.style = style;
    this.age = age;
    this.mesh.position.copy(position);
    this.mesh.quaternion.copy(rotation);
    this.mesh.material.color.set(style.color);
    this.mesh.visible = true;
    this.update(0);
  }
  update(dt) {
    if (!this.mesh.visible) return;
    this.age += dt;
    const { duration, startRadius, endRadius, opacity } = this.style;
    const remaining = 1 - Math.min(1, this.age / duration);
    this.mesh.scale.setScalar(endRadius - (endRadius - startRadius) * remaining ** 3);
    this.mesh.material.opacity = opacity * remaining ** 2;
    if (!remaining) this.clear();
  }
  clear() { this.mesh.visible = false; this.age = Infinity; }
}
