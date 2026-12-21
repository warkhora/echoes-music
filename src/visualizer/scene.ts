// The visualizer's 3D scene: echoes. The music leaves the center as rings that
// travel outwards; around each ring is the pitch (bass in front, treble at the
// back), and its height is how loud that was. A few specks of dust drift above.
// Loaded only when the visualizer opens, since Three.js is large.
import {
  BufferAttribute, BufferGeometry, Color, DataTexture, LinearFilter, LineSegments, NearestFilter, PerspectiveCamera, Points,
  RedFormat, RepeatWrapping, Scene, ShaderMaterial, UnsignedByteType, WebGLRenderer,
} from "three";
import { BANDS, History, RINGS, bassOf, follow, hexRgb } from "./levels";

const SEGMENTS = 256;
const DUST = 220;
const COLOR_EASE = 1.6; // per second

const RING_VERTEX = /* glsl */ `
  attribute vec2 ring; // index, angle 0..1
  uniform sampler2D history;
  uniform float head, travel, bass;
  varying float vHeight, vOut;

  float level(float index, float pitch) {
    return texture2D(history, vec2(pitch, (mod(head + index, ${RINGS}.0) + 0.5) / ${RINGS}.0)).r;
  }
  void main() {
    // Bass at the front, treble at the back, the same on both sides (without a crease).
    float pitch = 0.5 - 0.5 * cos(ring.y * 6.28318530718);
    pitch = (0.5 + pitch * ${BANDS - 1}.0) / ${BANDS}.0;
    float out01 = (ring.x + travel) / ${RINGS}.0;
    float h = level(ring.x, pitch);
    // The newest ring rises from flat instead of popping in.
    if (ring.x < 0.5) h *= travel;
    vOut = out01;
    vHeight = h;
    float radius = 0.55 + bass * 0.12 + pow(out01, 0.92) * 6.4;
    float angle = (ring.y - 0.25) * 6.28318530718;
    float y = h * (1.5 - out01) * 0.95;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(cos(angle) * radius, y, -sin(angle) * radius, 1.0);
  }
`;
const RING_FRAGMENT = /* glsl */ `
  uniform vec3 colorA, colorB, colorC;
  uniform float strength;
  varying float vHeight, vOut;
  void main() {
    vec3 c = mix(colorA, colorB, smoothstep(0.05, 0.75, vOut));
    c = mix(c, colorC, smoothstep(0.35, 1.0, vHeight));
    float fade = smoothstep(1.0, 0.45, vOut) * smoothstep(0.0, 0.035, vOut);
    gl_FragColor = vec4(c, min(fade * (0.32 + 0.9 * vHeight) * strength, 1.0));
  }
`;
const DUST_VERTEX = /* glsl */ `
  attribute vec3 seed;
  uniform float time, bass, size;
  varying float vShine;
  void main() {
    float angle = seed.x * 6.28318530718 + time * (0.012 + seed.y * 0.02);
    float radius = 1.2 + seed.y * 5.4;
    float y = 0.35 + seed.z * 2.3 + sin(time * 0.25 + seed.x * 40.0) * 0.16;
    vec4 at = modelViewMatrix * vec4(cos(angle) * radius, y, sin(angle) * radius, 1.0);
    vShine = 0.28 + 0.3 * bass + 0.22 * sin(time * 0.5 + seed.z * 50.0);
    gl_PointSize = size * (0.5 + seed.z) * (1.0 + bass * 0.5) / -at.z;
    gl_Position = projectionMatrix * at;
  }
`;
const DUST_FRAGMENT = /* glsl */ `
  uniform vec3 colorB;
  uniform float strength;
  varying float vShine;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    gl_FragColor = vec4(colorB, smoothstep(0.5, 0.0, d) * max(vShine, 0.0) * strength);
  }
`;

export interface Palette {
  /** Center, outer rings and loud peaks, as "#rrggbb". */
  colors: [string, string, string];
  light: boolean;
}

export class EchoScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(42, 1, 0.1, 40);
  private readonly history = new History();
  private readonly texture: DataTexture;
  private readonly uniforms;
  private readonly goal = [new Color(), new Color(), new Color()];
  private readonly bands = new Float32Array(BANDS);
  private time = 0;
  private colored = false;
  private wide = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
    this.renderer.setClearColor(0x000000, 0);
    const t = new DataTexture(this.history.data, BANDS, RINGS, RedFormat, UnsignedByteType);
    // Smooth around a ring; each ring is its own moment.
    t.magFilter = LinearFilter;
    t.minFilter = NearestFilter;
    t.wrapT = RepeatWrapping;
    t.unpackAlignment = 1;
    this.texture = t;
    this.uniforms = {
      history: { value: t }, head: { value: 0 }, travel: { value: 0 }, bass: { value: 0 }, time: { value: 0 }, size: { value: 30 }, strength: { value: 1 },
      colorA: { value: new Color() }, colorB: { value: new Color() }, colorC: { value: new Color() },
    };
    const material = (vertexShader: string, fragmentShader: string) => new ShaderMaterial({ uniforms: this.uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, depthTest: false });

    const ring = new Float32Array(RINGS * SEGMENTS * 4);
    for (let r = 0, i = 0; r < RINGS; r++) for (let s = 0; s < SEGMENTS; s++) for (const end of [0, 1]) {
      ring[i++] = r;
      ring[i++] = (s + end) / SEGMENTS;
    }
    const rings = new BufferGeometry();
    rings.setAttribute("ring", new BufferAttribute(ring, 2));
    // Three.js counts vertices by "position"; the shader makes the real ones.
    rings.setAttribute("position", new BufferAttribute(new Float32Array(RINGS * SEGMENTS * 6), 3));
    const lines = new LineSegments(rings, material(RING_VERTEX, RING_FRAGMENT));

    const dust = new BufferGeometry();
    dust.setAttribute("seed", new BufferAttribute(Float32Array.from({ length: DUST * 3 }, () => Math.random()), 3));
    dust.setAttribute("position", new BufferAttribute(new Float32Array(DUST * 3), 3));
    const specks = new Points(dust, material(DUST_VERTEX, DUST_FRAGMENT));
    lines.frustumCulled = specks.frustumCulled = false;
    this.scene.add(lines, specks);
    this.place();
  }

  resize(width: number, height: number) {
    if (!width || !height) return;
    const ratio = Math.min(window.devicePixelRatio, 1.75);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.wide = Math.min(1, this.camera.aspect / 1.5);
    this.camera.updateProjectionMatrix();
    this.uniforms.size.value = 30 * ratio * (height / 700);
  }

  setPalette(p: Palette) {
    p.colors.forEach((c, i) => this.goal[i].setRGB(...hexRgb(c)));
    this.uniforms.strength.value = p.light ? 1.3 : 1;
    if (!this.colored) this.easeColors(1);
    this.colored = true;
  }

  private easeColors(amount: number) {
    const { colorA, colorB, colorC } = this.uniforms;
    [colorA, colorB, colorC].forEach((u, i) => u.value.lerp(this.goal[i], amount));
  }

  /** The camera drifts slowly, and stands further back in a narrow window. */
  private place() {
    const a = Math.sin(this.time * 0.05) * 0.35;
    const back = 7.4 / this.wide;
    this.camera.position.set(Math.sin(a) * back, 3.5 + Math.sin(this.time * 0.07) * 0.35, Math.cos(a) * back);
    this.camera.lookAt(0, 0.1, 0);
  }

  /** One frame, `seconds` after the last. False when everything has come to rest. */
  frame(levels: ArrayLike<number>, seconds: number): boolean {
    this.time += seconds;
    follow(this.bands, levels, seconds);
    const u = this.uniforms;
    u.travel.value = this.history.advance(this.bands, seconds);
    u.head.value = this.history.head;
    u.bass.value = bassOf(this.bands);
    u.time.value = this.time;
    this.easeColors(1 - Math.exp(-seconds * COLOR_EASE));
    this.texture.needsUpdate = true;
    this.place();
    this.renderer.render(this.scene, this.camera);
    return !this.history.still || this.goal.some((g, i) => Math.abs(g.r - [u.colorA, u.colorB, u.colorC][i].value.r) + Math.abs(g.b - [u.colorA, u.colorB, u.colorC][i].value.b) > 0.01);
  }

  /** A single still picture, for people who prefer less motion. */
  still(levels: Float32Array) {
    this.history.fill(levels);
    this.uniforms.head.value = 0;
    this.uniforms.travel.value = 0.5;
    this.texture.needsUpdate = true;
    this.easeColors(1);
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.scene.traverse((o) => {
      if (o instanceof LineSegments || o instanceof Points) {
        o.geometry.dispose();
        (o.material as ShaderMaterial).dispose();
      }
    });
    this.texture.dispose();
    this.renderer.dispose();
  }
}
