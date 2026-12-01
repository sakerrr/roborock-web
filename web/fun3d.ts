// The fun layers in 3D: candies (canes at Christmas) floating and turning over the floor, dust
// bunnies hopping in overdue rooms, a string of glowing bulbs draped over the outer walls, a
// Christmas tree with presents by the dock, and a Santa hat and eyes on the robot. Scene units
// are 5 cm blocks, x/z centred on the map, y up (as in map3d.ts).

import * as THREE from "three";

/** What the 2D side worked out, in scene units (already centred). */
export interface Fun3D {
  candies: { x: number; z: number; lolly: boolean; colour: string; eaten: boolean }[] | null;
  canes: boolean; // Christmas: candies are candy canes
  bunnies: { x: number; z: number; gone: boolean }[] | null;
  lights: { x: number; z: number; nx: number; nz: number }[] | null; // anchors on the outer walls, outward normals
  tree: { x: number; z: number } | null;
  hat: boolean;
  face: boolean;
  key: string; // changes when anything but the eaten/gone flags does
}

const BULBS = [0xff2d3a, 0xffb21f, 0x22c55e, 0x2f7bff, 0xff4fb8, 0xffe9b0];

function glowTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, "rgba(255,255,255,1)");
  r.addColorStop(0.25, "rgba(255,255,255,0.55)");
  r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function stripeTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 16;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fbfbfb";
  g.fillRect(0, 0, 64, 16);
  g.fillStyle = "#e0263a";
  for (let x = -16; x < 64; x += 16) {
    g.beginPath();
    g.moveTo(x, 16);
    g.lineTo(x + 8, 16);
    g.lineTo(x + 16, 0);
    g.lineTo(x + 8, 0);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const mat = (color: number | string, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.5, ...extra });

interface Twinkle { mesh: THREE.Mesh; glow: THREE.Sprite; phase: number; speed: number; base: number }

export class FunScene {
  readonly group = new THREE.Group();
  animating = false;
  private key = "";
  private readonly glow = glowTexture();
  private readonly stripes = stripeTexture();
  private candies: { mesh: THREE.Group; eaten: boolean; spin: number }[] = [];
  private bunnies: { g: THREE.Group; gone: boolean; phase: number }[] = [];
  private twinkles: Twinkle[] = [];
  private star: THREE.Object3D | null = null;
  private readonly hat: THREE.Group;
  private readonly eyes: THREE.Group;

  constructor(
    robot: THREE.Group,
    private readonly dims: { robotR: number; robotH: number; wallH: number },
  ) {
    this.hat = this.makeHat();
    this.eyes = this.makeEyes();
    robot.add(this.hat, this.eyes);
    this.hat.visible = this.eyes.visible = false;
  }

  /** Show what's on; rebuilds only when the layout changed, else just eats candies. */
  set(f: Fun3D): void {
    this.hat.visible = f.hat;
    this.eyes.visible = f.face;
    if (f.key !== this.key) {
      this.key = f.key;
      this.clear();
      if (f.candies) this.buildCandies(f.candies, f.canes);
      if (f.bunnies) this.buildBunnies(f.bunnies);
      if (f.lights) this.buildLights(f.lights);
      if (f.tree) this.buildTree(f.tree.x, f.tree.z);
    }
    f.candies?.forEach((c, i) => this.candies[i] && (this.candies[i].eaten = c.eaten));
    f.bunnies?.forEach((b, i) => this.bunnies[i] && (this.bunnies[i].gone = b.gone));
    this.animating = this.group.children.length > 0;
  }

  /** Move what moves. */
  tick(now: number, camera: THREE.Camera): void {
    const t = now / 1000;
    for (const c of this.candies) {
      const target = c.eaten ? 0 : 1;
      const s = c.mesh.scale.x + (target - c.mesh.scale.x) * 0.18; // shrink away when eaten
      c.mesh.scale.setScalar(s < 0.02 ? 0 : s);
      c.mesh.visible = s >= 0.02;
      c.mesh.rotation.y = t * 0.9 + c.spin;
      c.mesh.position.y = 2.4 + Math.sin(t * 2 + c.spin) * 0.45;
    }
    for (const b of this.bunnies) {
      const target = b.gone ? 0 : 1;
      const s = b.g.scale.x + (target - b.g.scale.x) * 0.15;
      b.g.scale.setScalar(s < 0.02 ? 0 : s);
      b.g.visible = s >= 0.02;
      const hop = Math.max(0, Math.sin(t * 2.4 + b.phase));
      b.g.position.y = hop * hop * 1.6;
      b.g.rotation.y = Math.atan2(camera.position.x - b.g.position.x, camera.position.z - b.g.position.z);
    }
    for (const w of this.twinkles) {
      const k = 0.55 + 0.45 * Math.sin(t * w.speed + w.phase);
      (w.mesh.material as THREE.MeshStandardMaterial).emissiveIntensity = w.base * (0.6 + 0.6 * k);
      w.glow.material.opacity = 0.35 + 0.55 * k;
    }
    if (this.star) this.star.rotation.y = t * 0.8;
  }

  private clear(): void {
    for (const child of [...this.group.children]) {
      this.group.remove(child);
      child.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          for (const m of [o.material].flat()) m.dispose();
        }
        if (o instanceof THREE.Sprite) o.material.dispose();
      });
    }
    this.candies = [];
    this.bunnies = [];
    this.twinkles = [];
    this.star = null;
  }

  private sprite(color: number, size: number, opacity = 0.8): THREE.Sprite {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }));
    s.scale.setScalar(size);
    return s;
  }

  /* ---- candies ---- */

  private buildCandies(list: NonNullable<Fun3D["candies"]>, canes: boolean): void {
    const body = new THREE.SphereGeometry(1.15, 18, 12);
    const wrap = new THREE.ConeGeometry(0.95, 1.2, 12);
    const stick = new THREE.CylinderGeometry(0.18, 0.18, 4.2, 8);
    const disc = new THREE.CylinderGeometry(1.9, 1.9, 0.6, 24);
    const swirl = new THREE.TorusGeometry(1.1, 0.22, 8, 24);
    const cane = new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3([[0, -2.2, 0], [0, 0.8, 0], [0.2, 1.9, 0], [0.9, 2.5, 0], [1.7, 2.2, 0], [1.9, 1.5, 0]].map(([x, y, z]) => new THREE.Vector3(x, y, z))),
      40, 0.42, 10, false,
    );
    const caneMat = new THREE.MeshStandardMaterial({ map: this.stripes, roughness: 0.35 });
    const white = mat(0xf4f1ea, { roughness: 0.4 });
    const mats = new Map<string, THREE.MeshStandardMaterial>();
    const colourMat = (c: string) => mats.get(c) ?? mats.set(c, mat(c, { roughness: 0.28, metalness: 0.05 })).get(c)!;
    list.forEach((c, i) => {
      const g = new THREE.Group();
      if (c.lolly) {
        const s = new THREE.Mesh(stick, white);
        s.position.y = -1.6;
        const d = new THREE.Mesh(disc, colourMat(c.colour));
        d.rotation.x = Math.PI / 2;
        d.position.y = 1.2;
        const w = new THREE.Mesh(swirl, white);
        w.position.set(0, 1.2, 0.32);
        g.add(s, d, w);
      } else if (canes) {
        g.add(new THREE.Mesh(cane, caneMat));
      } else {
        const b = new THREE.Mesh(body, colourMat(c.colour));
        b.scale.set(1.35, 1, 1);
        const l = new THREE.Mesh(wrap, colourMat(c.colour));
        l.rotation.z = -Math.PI / 2;
        l.position.x = -1.9;
        const r = new THREE.Mesh(wrap, colourMat(c.colour));
        r.rotation.z = Math.PI / 2;
        r.position.x = 1.9;
        g.add(b, l, r);
      }
      g.position.set(c.x, 2.4, c.z);
      g.scale.setScalar(c.eaten ? 0 : 1);
      g.visible = !c.eaten;
      this.group.add(g);
      this.candies.push({ mesh: g, eaten: c.eaten, spin: (i * 1.7) % (Math.PI * 2) });
    });
  }

  /* ---- dust bunnies ---- */

  private buildBunnies(list: NonNullable<Fun3D["bunnies"]>): void {
    const fur = mat(0xb8b2aa, { roughness: 1, flatShading: true });
    const furGeo = new THREE.IcosahedronGeometry(2, 1);
    const ear = new THREE.CapsuleGeometry(0.32, 1.2, 4, 8);
    const eyeW = new THREE.SphereGeometry(0.42, 12, 10);
    const eyeB = new THREE.SphereGeometry(0.22, 10, 8);
    const white = mat(0xffffff, { roughness: 0.3 });
    const black = mat(0x1d2433, { roughness: 0.3 });
    list.forEach((b, i) => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(furGeo, fur);
      body.scale.set(1, 0.85, 1);
      body.position.y = 1.7;
      body.rotation.set(i, i * 2, 0);
      const l = new THREE.Mesh(ear, fur);
      l.position.set(-0.75, 3.7, 0);
      l.rotation.z = 0.25;
      const r = new THREE.Mesh(ear, fur);
      r.position.set(0.75, 3.7, 0);
      r.rotation.z = -0.25;
      g.add(body, l, r);
      for (const side of [-1, 1]) {
        const e = new THREE.Mesh(eyeW, white);
        e.position.set(side * 0.65, 2.1, 1.55);
        const p = new THREE.Mesh(eyeB, black);
        p.position.set(side * 0.62, 2.08, 1.88);
        g.add(e, p);
      }
      const holder = new THREE.Group();
      holder.position.set(b.x, 0, b.z);
      holder.add(g);
      this.group.add(holder);
      // Hop and face the camera on the inner group; the holder keeps the spot.
      this.bunnies.push({ g, gone: b.gone, phase: i * 1.3 });
      g.scale.setScalar(b.gone ? 0 : 1);
    });
  }

  /* ---- lights over the walls ---- */

  private buildLights(anchors: NonNullable<Fun3D["lights"]>): void {
    if (anchors.length < 4) return;
    const top = this.dims.wallH + 0.25;
    const pts: THREE.Vector3[] = [];
    const lows: { p: THREE.Vector3; n: THREE.Vector2 }[] = [];
    anchors.forEach((a, i) => {
      const b = anchors[(i + 1) % anchors.length];
      pts.push(new THREE.Vector3(a.x + a.nx * 0.4, top, a.z + a.nz * 0.4));
      // Between two anchors the cable drapes down the outside of the wall.
      const n = new THREE.Vector2(a.nx + b.nx, a.nz + b.nz).normalize();
      const low = new THREE.Vector3((a.x + b.x) / 2 + n.x * 1.4, top - 2.6, (a.z + b.z) / 2 + n.y * 1.4);
      pts.push(low);
      lows.push({ p: low, n });
    });
    const curve = new THREE.CatmullRomCurve3(pts, true, "catmullrom", 0.35);
    const cable = new THREE.Mesh(new THREE.TubeGeometry(curve, pts.length * 6, 0.16, 6, true), mat(0x173b24, { roughness: 0.8 }));
    this.group.add(cable);
    const bulbGeo = new THREE.SphereGeometry(0.62, 14, 12);
    const capGeo = new THREE.CylinderGeometry(0.36, 0.4, 0.6, 10);
    const cap = mat(0x163a22, { roughness: 0.7 });
    lows.forEach(({ p }, i) => {
      const colour = BULBS[i % BULBS.length];
      const bulb = new THREE.Mesh(bulbGeo, new THREE.MeshStandardMaterial({ color: colour, emissive: colour, emissiveIntensity: 1.4, roughness: 0.25 }));
      bulb.scale.set(1, 1.5, 1);
      bulb.position.set(p.x, p.y - 1.1, p.z);
      const c = new THREE.Mesh(capGeo, cap);
      c.position.set(p.x, p.y - 0.15, p.z);
      const glow = this.sprite(colour, 6.5);
      glow.position.copy(bulb.position);
      this.group.add(bulb, c, glow);
      this.twinkles.push({ mesh: bulb, glow, phase: (i * 2.399) % 6.28, speed: 1.6 + ((i * 7) % 10) / 6, base: 1.4 });
    });
  }

  /* ---- the tree ---- */

  private buildTree(x: number, z: number): void {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    // Pot and trunk.
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(3, 2.3, 3.2, 24), mat(0xb3212b, { roughness: 0.45 }));
    pot.position.y = 1.6;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(3.02, 0.32, 8, 32), mat(0xf2b630, { metalness: 0.6, roughness: 0.3 }));
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 3.15;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1, 3, 10), mat(0x6b3f1f, { roughness: 0.9 }));
    trunk.position.y = 4.4;
    g.add(pot, rim, trunk);
    // Tiers of branches, darker at the bottom, each with a dusting of snow on its hem.
    const tiers: [number, number, number, number][] = [
      [9.5, 8.5, 9.5, 0x1d7a3e],
      [8, 8, 14.5, 0x21894a],
      [6.3, 7.5, 19, 0x279a52],
      [4.4, 6.5, 23, 0x2fae5d],
    ];
    const needles = (c: number) => mat(c, { roughness: 0.95, flatShading: true });
    for (const [r, h, y, c] of tiers) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(r, h, 11, 2), needles(c));
      cone.position.y = y;
      cone.rotation.y = y;
      g.add(cone);
      const snow = new THREE.Mesh(new THREE.TorusGeometry(r * 0.93, 0.32, 6, 22), mat(0xf6fbff, { roughness: 1 }));
      snow.rotation.x = Math.PI / 2;
      snow.position.y = y - h / 2 + 0.25;
      g.add(snow);
    }
    // Baubles on the branches.
    const baubleGeo = new THREE.SphereGeometry(0.75, 16, 12);
    const colours = [0xe0242f, 0xf2b630, 0x2f6ee8, 0xd9dee6, 0xb23cc9];
    for (let i = 0; i < 16; i++) {
      const [r, h, y] = tiers[i % 4];
      const up = 0.15 + ((i * 0.37) % 0.5);
      const a = i * 2.4;
      const rr = r * (1 - up) * 0.98;
      const b = new THREE.Mesh(baubleGeo, mat(colours[i % colours.length], { metalness: 0.45, roughness: 0.18 }));
      b.position.set(Math.cos(a) * rr, y - h / 2 + h * up, Math.sin(a) * rr);
      g.add(b);
    }
    // Fairy lights.
    const fairyGeo = new THREE.SphereGeometry(0.3, 8, 6);
    for (let i = 0; i < 26; i++) {
      const [r, h, y] = tiers[i % 4];
      const up = 0.1 + ((i * 0.53) % 0.7);
      const a = i * 1.9 + 0.6;
      const rr = r * (1 - up) * 1.02;
      const m = new THREE.Mesh(fairyGeo, new THREE.MeshStandardMaterial({ color: 0xfff1c2, emissive: 0xffd36b, emissiveIntensity: 2 }));
      m.position.set(Math.cos(a) * rr, y - h / 2 + h * up, Math.sin(a) * rr);
      const glow = this.sprite(0xffd36b, 2.6, 0.7);
      glow.position.copy(m.position);
      g.add(m, glow);
      this.twinkles.push({ mesh: m, glow, phase: i * 1.1, speed: 2.2 + (i % 5) * 0.4, base: 2 });
    }
    // The star on top.
    const shape = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const a = Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 ? 0.95 : 2.2;
      if (i) shape.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      else shape.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    const star = new THREE.Mesh(
      new THREE.ExtrudeGeometry(shape, { depth: 0.6, bevelEnabled: true, bevelSize: 0.18, bevelThickness: 0.18, bevelSegments: 2 }),
      new THREE.MeshStandardMaterial({ color: 0xffd23f, emissive: 0xffb700, emissiveIntensity: 0.9, metalness: 0.5, roughness: 0.25 }),
    );
    star.geometry.center();
    const starHolder = new THREE.Group();
    starHolder.position.y = 27.6;
    starHolder.add(star, this.sprite(0xffe27a, 11, 0.85));
    g.add(starHolder);
    this.star = star;
    // Presents.
    const present = (px: number, pz: number, w: number, h: number, d: number, paper: number, ribbon: number, turn: number) => {
      const p = new THREE.Group();
      p.position.set(px, h / 2, pz);
      p.rotation.y = turn;
      const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(paper, { roughness: 0.55 }));
      const rib = mat(ribbon, { roughness: 0.35, metalness: 0.2 });
      const r1 = new THREE.Mesh(new THREE.BoxGeometry(w + 0.06, h + 0.06, d * 0.18), rib);
      const r2 = new THREE.Mesh(new THREE.BoxGeometry(w * 0.18, h + 0.06, d + 0.06), rib);
      const loop = new THREE.TorusGeometry(0.7, 0.2, 6, 14);
      const b1 = new THREE.Mesh(loop, rib);
      b1.position.set(-0.55, h / 2 + 0.45, 0);
      b1.rotation.set(0, 0, 0.6);
      const b2 = new THREE.Mesh(loop, rib);
      b2.position.set(0.55, h / 2 + 0.45, 0);
      b2.rotation.set(0, 0, -0.6);
      p.add(box, r1, r2, b1, b2);
      g.add(p);
    };
    present(-6.5, 4.5, 4.2, 3.2, 4.2, 0xd62839, 0xffd35a, 0.3);
    present(5.8, 5, 3.6, 2.6, 3.6, 0x2b59c3, 0xe9eef5, -0.4);
    present(-1, 7.2, 3, 2.2, 3, 0x1f8a44, 0xe0313b, 0.8);
    this.group.add(g);
  }

  /* ---- the robot's hat and eyes ---- */

  private makeHat(): THREE.Group {
    const { robotH } = this.dims;
    const g = new THREE.Group();
    const brim = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.42, 10, 24), mat(0xffffff, { roughness: 0.9 }));
    brim.rotation.x = Math.PI / 2;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(1.25, 3.4, 18), mat(0xd62839, { roughness: 0.7 }));
    cone.position.y = 1.7;
    cone.rotation.z = 0.35;
    const pom = new THREE.Mesh(new THREE.SphereGeometry(0.55, 12, 10), mat(0xffffff, { roughness: 0.9 }));
    pom.position.set(-0.6, 3.25, 0);
    g.add(brim, cone, pom);
    g.position.set(-0.6, robotH + 1.25, 0); // on the lidar dome
    return g;
  }

  private makeEyes(): THREE.Group {
    const { robotR, robotH } = this.dims;
    const g = new THREE.Group();
    const white = mat(0xffffff, { roughness: 0.25 });
    const black = mat(0x1d2433, { roughness: 0.25 });
    for (const side of [-1, 1]) {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.62, 14, 12), white);
      e.position.set(robotR * 0.62, robotH + 0.45, side * 1.05);
      const p = new THREE.Mesh(new THREE.SphereGeometry(0.34, 12, 10), black);
      p.position.set(robotR * 0.62 + 0.42, robotH + 0.55, side * 1.05);
      g.add(e, p);
    }
    return g;
  }
}
