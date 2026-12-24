// La sala: la biblioteca en 3D por la que se va del librero al estante y al libro. Tiene su propio lienzo y sólo dibuja
// cuando algo cambia. Lo que hay en cada estante lo dice una fuente (entrada.js):
//
//   fuente.leer()        { vanos: [{ id, nombre }], estantes: [vano][estante] → libros, aire: { id: metros } }
//   fuente.colocar(…)    un libro puesto a mano: entre cuáles, en qué estante y con cuánto espacio a su izquierda
//
// Ni el ambiente ni el tamaño de la sala deciden dónde está un libro: al cambiar de estilo o crecer, ninguno se mueve.

import * as THREE from 'three';

export class Sala {
  constructor(lienzo, fuente, avisos, { ambiente = 'clasica', noche = false } = {}) {
    this.lienzo = lienzo;
    this.avisos = avisos || {};
    this.fuente = fuente;
    this.ambiente = ambiente;
    this.noche = noche;
    this.aire = {}; // espacio libre que el lector dejó a la izquierda de un libro
    this.mano = null; // el libro que se lleva: { b, llevar, p, h }
    this.nivel = 0; // 0 biblioteca, 1 librero, 2 estante, 3 libro
    this.sec = 0;
    this.est = 0;
    this.libro = null;
    this.orden = 'mio';
    this.pan = 0;
    this.panE = null; // lo mismo dentro de un estante
    const r = (this.r = new THREE.WebGLRenderer({ canvas: lienzo, antialias: true, preserveDrawingBuffer: true }));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.shadowMap.autoUpdate = false;
    r.toneMapping = THREE.NeutralToneMapping;
    this.scene = new THREE.Scene();
    this.cam = new THREE.PerspectiveCamera(32, 1, 0.05, 80);
    this.ojo = new THREE.Vector3(0, 1.7, 12);
    this.mira = new THREE.Vector3(0, 1.8, 0);
    this.ojoA = this.ojo.clone();
    this.miraA = this.mira.clone();
    this.pr = new THREE.PMREMGenerator(r);
    this.scene.environment = this.entorno();
    this.rayo = new THREE.Raycaster();
    this.tx = {};
    this.quieto = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    this.escuchar();
    this.medir();
    this.montar(true);
    this.ir(true);
  }

  // ---------------------------------------------------------------- datos
  repartir() {
    const { vanos, estantes, aire } = this.fuente.leer();
    this.secs = vanos;
    this.estantes = estantes;
    this.aire = aire;
    this.altos = estantes.map((q) => q.slice(5).some((f) => f.length));
  }
  /** Los libros o las secciones cambiaron: se vuelve a leer todo, sin moverse de donde se está mirando. */
  refrescar() {
    const aqui = this.secs[this.sec] && this.secs[this.sec].id;
    this.montar(false);
    const i = this.secs.findIndex((s) => s.id === aqui);
    if (i >= 0) this.sec = i;
    else { this.sec = 0; this.nivel = 0; }
    if (this.libro) {
      const l = this.porId.get(this.libro.id);
      if (!l) { this.libro = null; this.nivel = Math.min(this.nivel, 2); }
      else if (this.nivel === 3) { this.sec = l.i; this.est = l.e; }
    }
    if (this.mano && !this.porId.has(this.mano.b.id)) this.mano = null;
    this.muebles.visible = this.nivel === 0;
    if (this.esc) this.esc.visible = this.nivel === 0;
    this.ponerLibros();
    this.sacar();
    this.ir();
    this.avisar();
  }
  static azar(txt) {
    let h = 2166136261;
    for (const c of String(txt)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return () => {
      h = (h + 0x6d2b79f5) | 0;
      let t = Math.imul(h ^ (h >>> 15), 1 | h);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------------------------------------------------------------- texturas dibujadas
  textura(clave, w, h, pinta, rx = 1, ry = 1) {
    const k = `${clave}|${rx}|${ry}`;
    if (this.tx[k]) return this.tx[k];
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    pinta(c.getContext('2d'), w, h, Sala.azar(clave));
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    t.anisotropy = 8;
    return (this.tx[k] = t);
  }
  madera(base, veta, rx = 1, ry = 1) {
    return this.textura('madera' + base + veta, 512, 512, (g, w, h, z) => {
      g.fillStyle = base; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 260; i++) {
        g.strokeStyle = veta; g.globalAlpha = 0.03 + z() * 0.13; g.lineWidth = 0.5 + z() * 2.4;
        const x = z() * w, a = z() * 9;
        g.beginPath(); g.moveTo(x, 0);
        g.bezierCurveTo(x + a, h * 0.3, x - a, h * 0.6, x + a * 0.4, h); g.stroke();
      }
    }, rx, ry);
  }
  piedra(base, junta, fila, rx = 1, ry = 1, tono = 0.08) {
    return this.textura('piedra' + base + junta + fila, 1024, 1024, (g, w, h, z) => {
      g.fillStyle = base; g.fillRect(0, 0, w, h);
      const H = h / fila;
      for (let f = 0; f < fila; f++) {
        let x = f % 2 ? -w / 8 : 0;
        while (x < w) {
          const W = w / 4 * (0.85 + (f % 3) * 0.12);
          g.globalAlpha = z() * tono * 2; g.fillStyle = z() > 0.5 ? '#fff' : '#000';
          g.fillRect(x, f * H, W, H);
          g.globalAlpha = 0.5; g.strokeStyle = junta; g.lineWidth = 3; g.strokeRect(x, f * H, W, H);
          x += W;
        }
      }
      for (let i = 0; i < 5000; i++) { g.globalAlpha = z() * 0.07; g.fillStyle = z() > 0.5 ? '#fff' : '#000'; const s = 1 + z() * 4; g.fillRect(z() * w, z() * h, s, s); }
    }, rx, ry);
  }
  espiga(a, b, rx, ry) {
    return this.textura('espiga' + a + b, 512, 512, (g, w, h, z) => {
      g.fillStyle = b; g.fillRect(0, 0, w, h);
      const L = 128, A = 32;
      for (let y = -4; y < 24; y++) for (let x = -1; x < 5; x++) {
        for (const s of [0, 1]) {
          g.save(); g.translate(x * L * 1.0 + s * (L / 2), y * A * 1.0); g.transform(1, s ? -0.5 : 0.5, 0, 1, 0, s ? 32 : 0);
          g.fillStyle = a; g.globalAlpha = 0.55 + z() * 0.45; g.fillRect(0, 0, L / 2 - 1.5, A - 1.5); g.restore();
        }
      }
    }, rx, ry);
  }
  liso(color, rug = 0.8, extra) { return new THREE.MeshStandardMaterial({ color, roughness: rug, ...extra }); }
  tex(map, rug = 0.7, extra) { return new THREE.MeshStandardMaterial({ map, roughness: rug, ...extra }); }
  entorno() {
    const s = new THREE.Scene();
    const c = new THREE.Mesh(new THREE.BoxGeometry(10, 6, 10), new THREE.MeshBasicMaterial({ color: 0x8d8375, side: THREE.BackSide }));
    const v = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 3.4), new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 8.6, 7.8) }));
    v.position.set(-4.9, 1, 1); v.rotation.y = Math.PI / 2;
    const p = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial({ color: 0x3b2a1c }));
    p.rotation.x = -Math.PI / 2; p.position.y = -2.9;
    s.add(c, v, p);
    return this.pr.fromScene(s, 0.04).texture;
  }

  // ---------------------------------------------------------------- los ambientes
  estilo() {
    const M = (n, v, rx, ry, rug = 0.55) => this.tex(this.madera(n, v, rx, ry), rug);
    const oro = this.liso('#c9a052', 0.32, { metalness: 0.9 });
    const E = {
      clasica: () => ({
        caja: this.liso('#e9e3d5', 0.62), fondo: this.liso('#cfc6b3', 0.85), tabla: this.liso('#ede8dc', 0.6), metal: oro,
        pared: this.liso('#dcd6c7', 0.9), suelo: this.tex(this.espiga('#b98f5f', '#7d5a36', 3, 4), 0.42), techo: this.liso('#efebe1', 0.95),
        arco: 'redondo', placaY: 3.03, aire: '#e6e3db', cielo: '#fff7ea', tierra: '#cdbfae', hemi: 1.5, sol: '#ffe7c0', solF: 5, clave: 1.5, noche: '#ffc37d',
      }),
      moderna: () => ({
        caja: M('#d8c3a2', '#a3855c', 0.5, 1, 0.6), fondo: this.liso('#f3f1ec', 0.9), tabla: M('#d8c3a2', '#a3855c', 1, 0.2, 0.6), metal: this.liso('#26262a', 0.45, { metalness: 0.5 }),
        pared: this.liso('#f0eee9', 0.95), suelo: this.liso('#bdb8af', 0.36), techo: this.liso('#f7f6f3', 0.95),
        arco: 'nada', placaY: 2.5, aire: '#eceae5', cielo: '#ffffff', tierra: '#c9c1b4', hemi: 1.7, sol: '#fff3de', solF: 4.4, clave: 1.4, noche: '#ffd9a8',
      }),
      alejandrina: () => ({
        caja: this.tex(this.piedra('#dcc394', '#a98a5a', 8, 0.4, 0.9), 0.85), fondo: this.liso('#b5905c', 0.9), tabla: M('#8f6237', '#4d301a', 1, 0.2, 0.6), metal: oro,
        pared: this.tex(this.piedra('#dfc89c', '#b0925f', 8, 2, 1.4), 0.9), suelo: this.tex(this.piedra('#e2cfa8', '#9d7f50', 4, 3, 3), 0.35), techo: this.liso('#efe4cc', 0.9),
        arco: 'nada', placaY: 2.52, aire: '#ead9b4', cielo: '#fff3dc', tierra: '#d2b88e', hemi: 1.35, sol: '#ffd28a', solF: 6, clave: 1.4, noche: '#ff9d4a',
      }),
      medieval: () => ({
        caja: M('#5a3d26', '#1f120a', 0.5, 1, 0.7), fondo: this.liso('#2c1d12', 0.95), tabla: M('#64452c', '#20130a', 1, 0.2, 0.7), metal: this.liso('#3a3835', 0.5, { metalness: 0.8 }),
        pared: this.tex(this.piedra('#a39c8e', '#5f594e', 8, 2, 1.5, 0.12), 0.95), suelo: this.tex(this.piedra('#8d877b', '#4a453c', 5, 3, 3, 0.14), 0.7), techo: this.tex(this.piedra('#938c7f', '#5f594e', 8, 3, 2, 0.1), 0.95),
        arco: 'ojiva', piedra: this.liso('#b3ab9b', 0.9), sillar: this.tex(this.piedra('#a39c8e', '#5f594e', 4, 0.7, 0.7, 0.12), 0.95), placaY: 2.49, aire: '#8f897d', cielo: '#dfe4ea', tierra: '#94897a', hemi: 1.15, sol: '#ffdca0', solF: 7, clave: 1.1, noche: '#ff9a48',
      }),
      antigua: () => ({
        caja: M('#6b3a22', '#2b1108', 0.5, 1, 0.36), fondo: this.liso('#3a1d11', 0.8), tabla: M('#74412a', '#2b1108', 1, 0.2, 0.36), metal: oro,
        pared: this.tex(this.damasco('#2f4a3f', '#3d5d4f', 6, 4), 0.85), suelo: this.tex(this.espiga('#8a5a35', '#4a2a16', 3, 4), 0.34), techo: this.liso('#d8ccb2', 0.95),
        arco: 'nada', placaY: 2.52, aire: '#4a4a3c', cielo: '#fff4e2', tierra: '#a08a74', hemi: 1.25, sol: '#ffd9a0', solF: 5.5, clave: 1.3, noche: '#ffb765',
      }),
    };
    return E[this.ambiente]();
  }
  damasco(a, b, rx, ry) {
    return this.textura('damasco' + a, 256, 256, (g, w, h) => {
      g.fillStyle = a; g.fillRect(0, 0, w, h); g.fillStyle = b;
      const flor = (x, y) => { g.save(); g.translate(x, y); for (let i = 0; i < 8; i++) { g.rotate(Math.PI / 4); g.beginPath(); g.ellipse(0, -30, i % 2 ? 7 : 11, i % 2 ? 18 : 28, 0, 0, 7); g.fill(); } g.restore(); };
      for (const [x, y] of [[64, 64], [192, 192], [64, 320], [192, -64], [320, 64], [-64, 192]]) flor(x, y);
    }, rx, ry);
  }

  // ---------------------------------------------------------------- construir
  montar(todo) {
    this.repartir();
    // siempre queda un librero libre, listo para una sección nueva
    const n = Math.max(4, this.secs.length + 1);
    const planta = this.altos.some(Boolean);
    const firma = [this.ambiente, n, planta, this.noche].join();
    if (todo || firma !== this.firma) {
      this.firma = firma;
      this.n = n;
      this.planta = planta;
      this.paso = 1.46;
      this.iw = 1.18;
      this.ancho = n * this.paso + 1.1;
      this.H = planta ? 5.5 : n > 5 ? 3.85 : 3.55;
      this.obra();
    }
    this.placas();
    this.ponerLibros();
    this.r.shadowMap.needsUpdate = true;
    this.pintar();
  }
  x(i) { return (i - (this.n - 1) / 2) * this.paso; }
  yEst(e) { return e < 5 ? 0.62 + (4 - e) * 0.34 : 3.58 + (e - 5) * 0.34; }
  caja(w, h, d, mat, x, y, z, op = {}) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = op.s !== 0; m.receiveShadow = true;
    (op.en || this.g).add(m);
    return m;
  }
  malla(geo, mat, x, y, z, en) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.castShadow = m.receiveShadow = true;
    (en || this.g).add(m);
    return m;
  }
  torno(p, mat, x, y, z, en, seg = 32) { return this.malla(new THREE.LatheGeometry(p.map(([a, b]) => new THREE.Vector2(a, b)), seg), mat, x, y, z, en); }
  obra() {
    if (this.g) {
      this.scene.remove(this.g);
      this.g.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.isLight && o.shadow && o.shadow.map) o.shadow.map.dispose(); });
    }
    const g = (this.g = new THREE.Group());
    this.scene.add(g);
    this.muebles = new THREE.Group();
    g.add(this.muebles);
    const S = (this.S = this.estilo());
    const { n, H, ancho: W, paso: P, iw } = this;
    const D = 16;
    const N = this.noche;
    const aire = new THREE.Color(S.aire).multiplyScalar(N ? 0.12 : 1);
    this.scene.background = aire;
    this.r.toneMappingExposure = N ? 0.95 : { clasica: 1.28, moderna: 1.12, alejandrina: 1.2, medieval: 1.75, antigua: 1.75 }[this.ambiente];
    this.scene.environmentIntensity = N ? 0.1 : 0.32;
    this.caja(W + 0.4, 0.1, D, S.suelo, 0, -0.05, D / 2, { s: 0 });
    this.caja(W + 0.4, 0.1, D, S.techo, 0, H + 0.05, D / 2, { s: 0 });
    this.caja(W + 0.4, H, 0.1, S.pared, 0, H / 2, -0.05, { s: 0 });
    for (const s of [-1, 1]) this.caja(0.1, H, D, S.pared, s * (W / 2 + 0.05), H / 2, D / 2, { s: 0 });

    // los libreros
    this.zonas = [];
    const pisos = this.planta ? [0, 1] : [0];
    for (const p of pisos) {
      const y0 = p ? 3.4 : 0, base = p ? 3.56 : 0.6, top = p ? 4.96 : 2.32;
      for (let i = 0; i <= n; i++) this.montante(this.x(i) - P / 2, y0, top + 0.02, p, S);
      for (let i = 0; i < n; i++) {
        const x = this.x(i);
        this.caja(iw + 0.02, top - y0, 0.03, S.fondo, x, (top + y0) / 2, 0.02);
        const k = p ? 4 : 5;
        for (let j = 0; j < k; j++) this.caja(iw + 0.04, this.ambiente === 'moderna' ? 0.03 : 0.022, 0.3, S.tabla, x, base + j * 0.34 + 0.009, 0.17);
        if (!p) this.zocalo(x, S);
        this.sombra(x, base, top, iw, p);
        const z = new THREE.Mesh(new THREE.BoxGeometry(P, p ? 1.7 : 3.3, 0.5), new THREE.MeshBasicMaterial({ visible: false }));
        z.position.set(x, p ? 4.2 : 1.65, 0.25); z.userData = { i };
        g.add(z); this.zonas.push(z);
      }
      this.remate(top, p, S);
    }
    if (this.planta) this.galeria(S);
    this.luces(S, N);
    this.escena(S, N);
  }
  /** Un degradado oscuro bajo cada tabla y al fondo: la penumbra de un estante lleno. */
  sombra(x, base, top, iw, p) {
    const t = this.textura('penumbra', 8, 64, (g, w, h) => {
      const d = g.createLinearGradient(0, 0, 0, h);
      d.addColorStop(0, 'rgba(20,12,6,.62)'); d.addColorStop(0.45, 'rgba(20,12,6,.18)'); d.addColorStop(1, 'rgba(20,12,6,.1)');
      g.fillStyle = d; g.fillRect(0, 0, w, h);
    });
    this.mPen ||= new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false });
    for (let j = 0; j < (p ? 4 : 5); j++) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(iw, 0.33), this.mPen);
      m.position.set(x, base + 0.17 + j * 0.34, 0.045); this.g.add(m);
    }
  }
  montante(x, y0, y1, p, S) {
    const A = this.ambiente, an = this.paso - this.iw, h = y1 - y0, ym = (y0 + y1) / 2;
    if (A === 'moderna') { this.caja(0.03, h, 0.32, S.caja, x - an / 2 + 0.01, ym, 0.17); this.caja(0.03, h, 0.32, S.caja, x + an / 2 - 0.01, ym, 0.17); this.caja(an - 0.02, h, 0.05, S.pared, x, ym, 0.1); return; }
    this.caja(an, h, 0.33, S.caja, x, ym, 0.165);
    if (A === 'clasica' || A === 'antigua') {
      // pilastra acanalada con basa y capitel
      this.caja(an * 0.72, h - 0.02, 0.05, S.caja, x, ym, 0.35);
      for (let k = -2; k <= 2; k++) this.caja(0.014, h - (p ? 0.5 : 1), 0.012, S.caja, x + k * 0.034, ym + (p ? 0 : 0.2), 0.381);
      this.caja(an * 0.95, 0.12, 0.09, S.caja, x, y0 + (p ? 0.12 : 0.06), 0.36);
      this.caja(an * 0.9, 0.035, 0.09, S.metal, x, y1 - 0.2, 0.36);
      this.caja(an * 0.98, 0.06, 0.12, S.caja, x, y1 - 0.05, 0.37);
      this.malla(new THREE.SphereGeometry(0.03, 16, 12), S.metal, x, y1 - 0.12, 0.38);
    } else if (A === 'medieval') {
      for (const [dx, dz, r] of [[0, 0.4, 0.062], [-0.075, 0.36, 0.034], [0.075, 0.36, 0.034]]) this.malla(new THREE.CylinderGeometry(r, r, h, 16), S.piedra, x + dx, ym, dz);
      this.caja(an * 1.02, 0.07, 0.2, S.piedra, x, y1 - 0.03, 0.38);
      this.caja(an * 1.02, 0.14, 0.2, S.piedra, x, y0 + 0.07, 0.38);
    }
    if (A === 'alejandrina' && !p) this.papiro(x, 0.78, 2.72, S);
  }
  /** Columna papiriforme: basa, fuste con éntasis, bandas pintadas y capitel abierto. */
  papiro(x, z, h, S) {
    const pi = this.liso('#e3cda0', 0.8), az = this.liso('#2f6f86', 0.7), ro = this.liso('#a8452c', 0.7);
    this.torno([[0, 0], [0.2, 0], [0.2, 0.09], [0.14, 0.12], [0.125, 0.16], [0.14, 0.7], [0.115, h - 0.52]], pi, x, 0, z);
    [[0, ro], [0.045, az], [0.09, S.metal], [0.135, az]].forEach(([d, m]) => this.malla(new THREE.CylinderGeometry(0.123, 0.123, 0.034, 28), m, x, h - 0.53 + d, z));
    this.torno([[0.11, 0], [0.115, 0.1], [0.15, 0.24], [0.225, 0.34], [0.23, 0.36], [0, 0.36]], pi, x, h - 0.39, z);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2, hoja = this.malla(new THREE.SphereGeometry(0.03, 10, 10), i % 2 ? az : ro, x + Math.cos(a) * 0.137, h - 0.22, z + Math.sin(a) * 0.137);
      hoja.scale.set(0.6, 3.4, 0.6); hoja.rotation.set(Math.sin(a) * 0.3, 0, -Math.cos(a) * 0.3);
    }
    this.caja(0.24, 0.07, 0.24, pi, x, h + 0.005, z);
  }
  zocalo(x, S) {
    const A = this.ambiente, iw = this.iw;
    if (A === 'moderna') { this.caja(iw + 0.02, 0.32, 0.34, S.caja, x, 0.4, 0.18); this.caja(0.005, 0.32, 0.345, S.metal, x, 0.4, 0.18); return; }
    this.caja(iw + 0.02, 0.6, 0.36, S.caja, x, 0.3, 0.18);
    this.caja(iw + 0.06, 0.04, 0.42, S.tabla, x, 0.59, 0.2);
    if (A === 'alejandrina') { this.caja(iw, 0.12, 0.012, this.greca(), x, 0.44, 0.364); return; }
    for (const s of [-1, 1]) {
      this.caja(iw * 0.44, 0.4, 0.02, S.caja, x + s * iw * 0.245, 0.31, 0.365);
      this.caja(iw * 0.35, 0.3, 0.015, S.tabla, x + s * iw * 0.245, 0.31, 0.378);
      this.malla(new THREE.SphereGeometry(0.014, 12, 10), S.metal, x + s * 0.045, 0.34, 0.39);
    }
  }
  greca() {
    return (this.mGreca ||= this.tex(this.textura('greca', 1024, 96, (g, w, h) => {
      g.fillStyle = '#2f6f86'; g.fillRect(0, 0, w, h);
      g.strokeStyle = '#e8d3a2'; g.lineWidth = 9; g.strokeRect(-20, 7, w + 40, h - 14);
      for (let x = 0; x < w; x += 64) { g.beginPath(); g.moveTo(x + 4, 76); g.lineTo(x + 4, 24); g.lineTo(x + 52, 24); g.lineTo(x + 52, 60); g.lineTo(x + 26, 60); g.lineTo(x + 26, 42); g.stroke(); }
    }), 0.8));
  }
  /** Lo que corona los libreros: arcos de medio punto, ojivas, cornisa o un simple tablero. */
  remate(top, p, S) {
    const A = this.ambiente, { n, iw, paso: P } = this, L = n * P + 0.3;
    const cornisa = (y, e = 1) => {
      this.caja(L, 0.16 * e, 0.36, S.caja, 0, y + 0.08 * e, 0.18);
      this.caja(L, 0.045, 0.46, S.caja, 0, y + 0.19 * e, 0.22);
      this.caja(L, 0.04, 0.56, S.caja, 0, y + 0.235 * e, 0.27);
      for (let x = -L / 2 + 0.04; x < L / 2; x += 0.09) this.caja(0.045, 0.04, 0.05, S.caja, x, y + 0.155 * e, 0.42);
    };
    if (p) { A === 'moderna' ? this.caja(L, 0.05, 0.34, S.caja, 0, top + 0.02, 0.18) : cornisa(top, 0.9); return; }
    if (S.arco === 'redondo' || S.arco === 'ojiva') {
      const oj = S.arco === 'ojiva', R = iw / 2, alto = oj ? 1.0 : 0.9;
      for (let i = 0; i < n; i++) {
        const f = new THREE.Shape();
        f.moveTo(-P / 2, 0); f.lineTo(-P / 2, alto); f.lineTo(P / 2, alto); f.lineTo(P / 2, 0); f.lineTo(R, 0);
        const curva = [];
        if (oj) { for (let k = 0; k <= 16; k++) { const a = (k / 16) * (Math.PI / 3.35); curva.push([-R * 0.6 + 1.6 * R * Math.cos(a), 1.6 * R * Math.sin(a)]); } const q = curva.filter((c) => c[0] > 0); curva.length = 0; curva.push(...q, [0, 1.6 * R * Math.sin(Math.acos(0.375))], ...q.slice().reverse().map(([a, b]) => [-a, b])); }
        else for (let k = 0; k <= 28; k++) { const a = (k / 28) * Math.PI; curva.push([R * Math.cos(a), R * Math.sin(a)]); }
        curva.forEach(([a, b]) => f.lineTo(a, b));
        f.lineTo(-R, 0);
        this.malla(new THREE.ExtrudeGeometry(f, { depth: 0.33, bevelEnabled: false }), oj ? S.sillar : S.caja, this.x(i), top, 0);
        this.malla(new THREE.PlaneGeometry(iw, alto), oj ? S.pared : S.fondo, this.x(i), top + alto / 2, 0.03);
        const tubo = new THREE.CatmullRomCurve3(curva.map(([a, b]) => new THREE.Vector3(a, b, 0)), false, 'centripetal');
        this.malla(new THREE.TubeGeometry(tubo, 60, oj ? 0.034 : 0.026, 10), oj ? S.piedra : S.metal, this.x(i), top, 0.345);
        if (oj) this.malla(new THREE.TubeGeometry(tubo, 60, 0.02, 8), S.piedra, this.x(i), top - 0.02, 0.4).scale.setScalar(1.08);
        this.adorno(i, top, S);
      }
      if (!oj) { this.caja(L, 0.03, 0.4, S.metal, 0, top + alto + 0.01, 0.19); cornisa(top + alto + 0.02, 0.7); } else this.caja(L, 0.08, 0.42, S.pared, 0, top + alto + 0.04, 0.2);
    } else if (A === 'moderna') {
      this.caja(L - 0.3, 0.04, 0.34, S.caja, 0, top + 0.02, 0.18);
    } else if (A === 'alejandrina') {
      this.caja(L, 0.42, 0.5, S.caja, 0, top + 0.21, 0.25);
      this.caja(L, 0.34, 0.6, S.caja, 0, 2.94, 0.7);
      const fr = this.greca().clone(); fr.map = this.greca().map.clone(); fr.map.repeat.set(n, 1);
      this.caja(L, 0.15, 0.02, fr, 0, 2.95, 1.005);
      this.caja(L, 0.05, 0.72, S.caja, 0, 3.13, 0.7);
      this.caja(L, 0.03, 0.66, S.metal, 0, 2.79, 0.7);
    } else cornisa(top + 0.02, 1.7);
  }
  adorno(i, top, S) {
    const x = this.x(i), oro = S.metal;
    if (this.ambiente === 'clasica') {
      // un busto o una urna en el luneto
      const m = this.liso('#f4f0e6', 0.6);
      if (i % 2) this.torno([[0, 0], [0.07, 0], [0.07, 0.02], [0.03, 0.05], [0.09, 0.14], [0.1, 0.2], [0.06, 0.25], [0.08, 0.28], [0, 0.29]], m, x, top + 0.03, 0.18);
      else {
        this.torno([[0, 0], [0.065, 0], [0.065, 0.03], [0.035, 0.06], [0.04, 0.09]], m, x, top + 0.03, 0.18);
        const t = this.malla(new THREE.SphereGeometry(0.1, 20, 16), m, x, top + 0.14, 0.18); t.scale.set(1.05, 0.55, 0.6);
        this.malla(new THREE.CylinderGeometry(0.032, 0.04, 0.09, 14), m, x, top + 0.21, 0.18);
        const c = this.malla(new THREE.SphereGeometry(0.058, 20, 16), m, x, top + 0.29, 0.19); c.scale.set(0.88, 1.18, 1);
        this.malla(new THREE.SphereGeometry(0.012, 8, 8), m, x, top + 0.285, 0.25);
      }
    }
  }
  galeria(S) {
    const A = this.ambiente, L = this.n * this.paso + 1.1, y = 3.38;
    const piso = A === 'medieval' ? S.tabla : S.caja;
    this.caja(L, 0.1, 0.95, piso, 0, y - 0.03, 0.75);
    if (A !== 'moderna') this.caja(L, 0.05, 1.02, piso, 0, y - 0.005, 0.76);
    const z = 1.16, alto = 0.42;
    if (A === 'moderna') {
      this.caja(L, alto, 0.012, new THREE.MeshStandardMaterial({ color: '#dfeeee', transparent: true, opacity: 0.22, roughness: 0.05 }), 0, y + alto / 2, z, { s: 0 });
    } else for (let x = -L / 2 + 0.06; x < L / 2; x += A === 'medieval' ? 0.17 : 0.13) {
      if (A === 'medieval') this.caja(0.028, alto, 0.028, S.caja, x, y + alto / 2, z);
      else this.malla(new THREE.CylinderGeometry(0.009, 0.009, alto, 8), S.metal, x, y + alto / 2, z);
    }
    this.caja(L, 0.035, 0.06, A === 'moderna' ? S.metal : S.caja === undefined ? S.metal : S.tabla, 0, y + alto + 0.015, z);
  }
  luces(S, N) {
    const { ancho: W, H } = this, g = this.g;
    g.add(new THREE.HemisphereLight(N ? '#6f7fa8' : S.cielo, N ? '#3a2616' : S.tierra, N ? 0.55 : S.hemi));
    const luz = (c, f, x, y, z, res, rad) => {
      const l = new THREE.DirectionalLight(c, f);
      l.position.set(x, y, z); l.target.position.set(0, 1.6, 0.3); l.castShadow = true;
      const s = l.shadow; s.mapSize.set(res, res); s.radius = rad; s.bias = -0.0006; s.normalBias = 0.012;
      Object.assign(s.camera, { left: -W * 0.62, right: W * 0.62, top: H * 0.9, bottom: -H * 0.8, near: 0.5, far: 40 });
      g.add(l, l.target);
      return l;
    };
    luz(N ? '#8fa4d8' : S.cielo, N ? 0.35 : S.clave, -W * 0.25, 6.5, 9, 2048, 5);
    if (!N) {
      // el sol entra por una ventana que no se ve: deja su dibujo sobre los lomos
      const sol = luz(S.sol, S.solF * 0.62, -W * 0.6, 5.2, 7.5, 2048, 2.2);
      const dir = sol.position.clone().sub(sol.target.position), c = sol.target.position.clone().add(dir.clone().multiplyScalar(0.72));
      const f = new THREE.Shape(); const R = 30;
      f.moveTo(-R, -R); f.lineTo(R, -R); f.lineTo(R, R); f.lineTo(-R, R);
      const hueco = (x, y, w, h) => { const p = new THREE.Path(); p.moveTo(x, y); p.lineTo(x, y + h); if (S.arco === 'ojiva') { p.lineTo(x + w / 2, y + h + w * 0.7); } else if (S.arco === 'redondo') p.absarc(x + w / 2, y + h, w / 2, Math.PI, 0, true); p.lineTo(x + w, y + h); p.lineTo(x + w, y); f.holes.push(p); };
      const u = this.ambiente === 'moderna' ? [[-1.5, 1.15], [-0.28, 1.15], [0.94, 1.15]] : [[-1.5, 0.42], [-1.02, 0.42], [0.55, 0.42], [1.03, 0.42]];
      for (const [x, w] of u) for (let k = 0; k < 3; k++) if (k < 2 || S.arco === 'nada') hueco(x, -1 + k * 0.66, w, 0.6); else hueco(x, -1 + k * 0.66, w, 0.3);
      const m = new THREE.Mesh(new THREE.ShapeGeometry(f, 20), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false, depthWrite: false }));
      m.position.copy(c); m.lookAt(sol.target.position); m.castShadow = true; g.add(m);
    }
    const f = (x, y, z, k = 1, d = 7) => { const l = new THREE.PointLight(S.noche, (N ? 6.5 : 0.8) * k, d, 1.7); l.position.set(x, y, z); g.add(l); };
    const k = Math.min(4, Math.ceil(this.n / 2));
    for (let i = 0; i < k; i++) f(((i + 0.5) / k - 0.5) * W * 0.92, 2.55, 1.75, 1.0);
    if (this.planta) for (const s of [-0.3, 0.3]) f(s * W, 4.7, 1.9, 0.9);
    f(0.45, 1.35, 3.3, 0.6, 5);
  }
  /** Lo que da vida a cada sala: mesa, lámpara, alfombra, columnas, vigas. */
  escena(S, N) {
    const A = this.ambiente, m = this.muebles, { H, ancho: W, n, paso: P } = this;
    const luzM = new THREE.MeshBasicMaterial({ color: new THREE.Color(S.noche).lerp(new THREE.Color('#fff'), 0.5).multiplyScalar(N ? 1.2 : 1), toneMapped: false });
    const alf = (a, b, c, w = 3.6, d = 2.3) => {
      const t = this.textura('alfombra' + a, 512, 320, (g, w, h) => {
        g.fillStyle = a; g.fillRect(0, 0, w, h);
        [[14, b, 6], [30, c, 3], [44, b, 10], [62, c, 3]].forEach(([o, col, l]) => { g.strokeStyle = col; g.lineWidth = l; g.strokeRect(o, o, w - 2 * o, h - 2 * o); });
        g.fillStyle = b; for (let y = 90; y < h - 70; y += 34) for (let x = 92 + ((y / 34) % 2 | 0) * 17; x < w - 80; x += 34) { g.beginPath(); g.moveTo(x, y - 9); g.lineTo(x + 9, y); g.lineTo(x, y + 9); g.lineTo(x - 9, y); g.fill(); }
      });
      this.caja(w, 0.012, d, this.tex(t, 0.98), 0, 0.008, 3.2, { en: m, s: 0 });
    };
    const mesa = (mat, pata, w = 1.7) => {
      this.caja(w, 0.05, 0.8, mat, 0, 0.76, 3.2, { en: m });
      if (pata === 'cajones') for (const s of [-1, 1]) { this.caja(0.42, 0.7, 0.7, mat, s * (w / 2 - 0.26), 0.37, 3.2, { en: m }); }
      else for (const sx of [-1, 1]) for (const sz of [-1, 1]) pata === 'torno' ? this.torno([[0, 0], [0.035, 0], [0.03, 0.1], [0.045, 0.2], [0.03, 0.4], [0.045, 0.6], [0.045, 0.74]], mat, sx * (w / 2 - 0.1), 0, 3.2 + sz * 0.3, m, 16) : this.caja(0.03, 0.74, 0.03, pata, sx * (w / 2 - 0.06), 0.37, 3.2 + sz * 0.34, { en: m });
    };
    const abierto = (x, z) => {
      const p = this.liso('#f3ecdb', 0.9);
      for (const s of [-1, 1]) { const h = this.caja(0.16, 0.022, 0.22, p, x + s * 0.082, 0.805, z, { en: m }); h.rotation.z = s * 0.1; }
      this.caja(0.35, 0.01, 0.235, this.liso('#5a2a26', 0.7), x, 0.79, z, { en: m });
    };
    const vela = (x, y, z, en) => { this.malla(new THREE.CylinderGeometry(0.014, 0.014, 0.12, 12), this.liso('#f1e6cb', 0.6), x, y + 0.06, z, en); const l = this.malla(new THREE.SphereGeometry(0.014, 10, 10), luzM, x, y + 0.145, z, en); l.scale.y = 2; l.castShadow = false; };
    const banquero = (x) => {
      this.torno([[0, 0], [0.08, 0], [0.07, 0.02], [0.012, 0.04], [0.012, 0.3]], S.metal, x, 0.785, 3.1, m);
      const p = this.malla(new THREE.CylinderGeometry(0.06, 0.06, 0.28, 20, 1, true, Math.PI / 2, Math.PI), new THREE.MeshStandardMaterial({ color: '#1f6b4c', emissive: '#2a8a60', emissiveIntensity: N ? 0.9 : 0.25, side: THREE.DoubleSide, roughness: 0.25 }), x, 1.1, 3.12, m);
      p.rotation.z = Math.PI / 2;
    };
    const escalera = (x, alto, mat) => {
      const e = new THREE.Group(); e.position.set(x, 0, 0.98); e.rotation.x = -0.2; this.g.add(e); this.esc = e;
      for (const s of [-1, 1]) this.caja(0.035, alto, 0.05, mat, s * 0.2, alto / 2, 0, { en: e });
      for (let y = 0.25; y < alto - 0.1; y += 0.26) this.caja(0.38, 0.025, 0.06, mat, 0, y, 0, { en: e });
      const r = this.malla(new THREE.CylinderGeometry(0.012, 0.012, n * P, 10), S.metal, 0, 2.38, 0.46); r.rotation.z = Math.PI / 2;
    };
    const ventana = (x, forma) => {
      // en las paredes laterales: vanos luminosos que se ven en fuga
      for (const z of [2.2, 4.4, 6.6]) for (const s of [-1, 1]) {
        const c = new THREE.MeshBasicMaterial({ color: new THREE.Color(N ? '#1c2740' : '#fffaf0').multiplyScalar(N ? 1 : 1.15) });
        const w = 1.05, y0 = 0.95, h = Math.min(H - 1.6, 2.2);
        const f = new THREE.Shape(); f.moveTo(-w / 2, 0); f.lineTo(-w / 2, h - w / 2);
        if (forma === 'arco') f.absarc(0, h - w / 2, w / 2, Math.PI, 0, true); else if (forma === 'ojiva') f.lineTo(0, h + 0.12); else { f.lineTo(-w / 2, h); f.lineTo(w / 2, h); }
        f.lineTo(w / 2, h - w / 2); f.lineTo(w / 2, 0);
        const v = new THREE.Mesh(new THREE.ShapeGeometry(f, 24), c); v.position.set(s * (W / 2 - 0.006), y0, z); v.rotation.y = -s * Math.PI / 2; this.g.add(v);
        const bar = A === 'moderna' ? S.metal : A === 'medieval' ? S.metal : S.caja;
        for (const k of [-0.5, 0, 0.5]) this.caja(0.05, h - (k ? w / 2 : 0), 0.035, bar, s * (W / 2 - 0.02), y0 + (h - (k ? w / 2 : 0)) / 2, z + k * w, { s: 0 });
        for (let y = 0; y < h - 0.3; y += 0.5) this.caja(0.05, 0.03, w, bar, s * (W / 2 - 0.02), y0 + y, z, { s: 0 });
      }
    };
    if (A === 'clasica') {
      alf('#8d3f36', '#d9c08c', '#2f4250'); ventana(0, 'arco');
      mesa(this.tex(this.madera('#9a6b41', '#5a381d'), 0.4), 'torno'); banquero(-0.5); abierto(0.15, 3.25);
      for (let x = -W / 2 + W / (n * 2); x < W / 2; x += W / n) this.caja(0.09, 0.12, 14, S.techo, x, H - 0.06, 7.2, { s: 0 });
      for (let z = 0.8; z < 12; z += 1.5) this.caja(W, 0.12, 0.09, S.techo, 0, H - 0.06, z, { s: 0 });
      escalera(this.x(n - 1) - P / 2, 2.55, this.tex(this.madera('#a97a4c', '#5a381d'), 0.45));
    } else if (A === 'moderna') {
      alf('#d9d3c6', '#c3bbab', '#cfc8ba', 3.4, 2.1); ventana(0, 'recta');
      const ma = this.tex(this.madera('#cdb38c', '#a3855c'), 0.5); mesa(ma, S.metal, 1.6); abierto(-0.2, 3.2);
      for (const [x, y] of [[-0.55, H - 0.92], [0, H - 0.7], [0.55, H - 1.0]]) {
        this.malla(new THREE.CylinderGeometry(0.003, 0.003, H - y, 6), S.metal, x, (H + y) / 2, 3.1, m);
        const b = this.malla(new THREE.SphereGeometry(0.12, 28, 20), luzM, x, y, 3.1, m); b.castShadow = false;
      }
      const tira = new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff0d4').multiplyScalar(N ? 1.6 : 1.2) });
      for (let i = 0; i < n; i++) for (let j = 0; j < 5; j++) this.caja(this.iw - 0.04, 0.007, 0.012, tira, this.x(i), 0.62 + j * 0.34 + 0.312, 0.06, { s: 0 });
      // un ficus
      const v = this.liso('#4f6b46', 0.8), px = -W / 2 + 0.5; this.torno([[0, 0], [0.15, 0], [0.2, 0.36], [0.17, 0.36], [0, 0.32]], this.liso('#e7e3da', 0.7), px, 0, 0.75);
      const z = Sala.azar('ficus'); for (let i = 0; i < 46; i++) { const a = z() * 6.28, q = z(), h = this.malla(new THREE.SphereGeometry(0.1, 10, 8), v, px + Math.cos(a) * (0.12 + q * 0.26), 0.7 + z() * 0.95, 0.75 + Math.sin(a) * (0.12 + q * 0.22)); h.scale.set(1, 0.18, 0.55); h.rotation.set(z() - 0.5, a, z() * 1.2 - 0.6); }
      this.malla(new THREE.CylinderGeometry(0.014, 0.02, 1.1, 8), this.liso('#6e5a42', 0.8), px, 0.85, 0.75);
    } else if (A === 'alejandrina') {
      const pi = this.liso('#e6d2a8', 0.7);
      this.caja(1.9, 0.09, 0.85, pi, 0, 0.74, 3.2, { en: m }); for (const s of [-1, 1]) this.caja(0.22, 0.7, 0.7, pi, s * 0.66, 0.35, 3.2, { en: m });
      const pa = this.liso('#efdcae', 0.9), fuego = new THREE.MeshBasicMaterial({ color: '#ffa63d', toneMapped: false });
      this.caja(0.6, 0.006, 0.26, pa, 0, 0.79, 3.25, { en: m });
      for (const s of [-1, 1]) { const r = this.malla(new THREE.CylinderGeometry(0.028, 0.028, 0.28, 18), pa, s * 0.31, 0.812, 3.25, m); r.rotation.x = Math.PI / 2; }
      // un estanque con el cielo y dos pebeteros
      const agua = new THREE.MeshStandardMaterial({ color: '#2f8a96', roughness: 0.08, metalness: 0.2 });
      this.caja(3.1, 0.1, 1.5, pi, 0, 0.05, 5.1, { en: m }); this.caja(2.8, 0.02, 1.2, agua, 0, 0.1, 5.1, { en: m, s: 0 });
      for (const s of [-1, 1]) {
        this.torno([[0, 0], [0.13, 0], [0.1, 0.05], [0.028, 0.1], [0.028, 0.95], [0.16, 1.08], [0.19, 1.16], [0, 1.12]], S.metal, s * 1.75, 0, 3.2, m);
        for (const [dx, k] of [[0, 1], [-0.05, 0.7], [0.05, 0.75]]) { const l = this.malla(new THREE.ConeGeometry(0.05 * k, 0.24 * k, 14), fuego, s * 1.75 + dx, 1.16 + 0.12 * k, 3.2, m); l.castShadow = false; }
      }
      // rollos de papiro en el altillo de la cornisa
      const z = Sala.azar('rollos');
      if (!this.planta) for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) { const f = k < 5 ? 0 : 1, r = this.malla(new THREE.CylinderGeometry(0.05, 0.05, 0.4, 16), z() > 0.3 ? pa : this.liso('#d5b47c', 0.9), this.x(i) - 0.22 + (f ? (k - 5) * 0.106 + 0.053 : k * 0.106), 3.21 + f * 0.09, 0.72); r.rotation.x = Math.PI / 2; }
      ventana(0, 'recta');
    } else if (A === 'medieval') {
      ventana(0, 'ojiva');
      const mt = S.caja; mesa(mt, 'cajones', 1.9); abierto(0.05, 3.2);
      vela(-0.55, 0.785, 3.15, m); vela(-0.47, 0.785, 3.25, m); vela(0.6, 0.785, 3.15, m);
      // corona de velas
      const y = H - (this.planta ? 1.5 : 0.75), aro = this.malla(new THREE.TorusGeometry(0.62, 0.022, 10, 48), S.metal, 0, y, 3.1, m); aro.rotation.x = Math.PI / 2;
      for (let i = 0; i < 10; i++) { const a = (i / 10) * 6.283; vela(Math.cos(a) * 0.62, y + 0.01, 3.1 + Math.sin(a) * 0.62, m); }
      for (let i = 0; i < 3; i++) { const a = (i / 3) * 6.283 + 0.5, c = this.malla(new THREE.CylinderGeometry(0.006, 0.006, Math.hypot(0.62, H - y), 6), S.metal, Math.cos(a) * 0.31, (H + y) / 2, 3.1 + Math.sin(a) * 0.31, m); c.lookAt(0, H, 3.1); c.rotateX(Math.PI / 2); }
      for (let i = 0; i <= n; i += 1) { this.caja(0.17, 0.24, 14, S.tabla, this.x(i) - P / 2, H - 0.12, 7, { s: 0 }); }
      for (let z = 1.6; z < 12; z += 2.6) this.caja(W, 0.2, 0.2, S.tabla, 0, H - 0.3, z, { s: 0 });
      // estandartes
      const t = this.liso('#7b2a2a', 0.95); for (const s of [-1, 1]) for (const z of [3.3, 5.5]) { this.caja(0.03, 1.5, 0.5, t, s * (W / 2 - 0.05), 2.1, z); this.caja(0.035, 0.05, 0.6, S.metal, s * (W / 2 - 0.05), 2.88, z); }
    } else {
      alf('#5b2323', '#c29a56', '#25353c', 3.8, 2.4); ventana(0, 'arco');
      mesa(S.caja, 'cajones', 1.8); banquero(0.5); abierto(-0.15, 3.25);
      if (!this.planta && this.n > 5) for (let i = 1; i < n; i += 2) {
        const an = 0.62, al = 0.44, y = 3.32, x = this.x(i) - P / 2, z = Sala.azar('cuadro' + i);
        const t = this.textura('cuadro' + i, 256, 180, (g, w, h) => { const d = g.createLinearGradient(0, 0, 0, h); d.addColorStop(0, '#c9b98d'); d.addColorStop(0.55, '#d8b27a'); d.addColorStop(0.56, '#4c5236'); d.addColorStop(1, '#24261a'); g.fillStyle = d; g.fillRect(0, 0, w, h); for (let k = 0; k < 40; k++) { g.fillStyle = z() > 0.5 ? '#2f3a26' : '#565a34'; g.globalAlpha = 0.6; const a = z() * w, b = 96 + z() * 24, r = 8 + z() * 22; g.beginPath(); g.ellipse(a, b, r, r * 0.8, 0, 0, 7); g.fill(); } });
        this.caja(an + 0.1, al + 0.1, 0.05, S.metal, x, y, 0.03); this.caja(an, al, 0.06, this.tex(t, 0.5), x, y, 0.03);
      }
      // globo terráqueo
      const tierra = this.tex(this.textura('globo', 512, 256, (g, w, h, z) => { g.fillStyle = '#c9ad74'; g.fillRect(0, 0, w, h); g.fillStyle = '#8b6b3a'; for (let i = 0; i < 9; i++) { g.beginPath(); const x = z() * w, y = 60 + z() * 130; for (let k = 0; k < 12; k++) { const a = (k / 12) * 6.28, r = 16 + z() * 34; g.lineTo(x + Math.cos(a) * r * 1.4, y + Math.sin(a) * r); } g.fill(); } g.strokeStyle = 'rgba(70,45,20,.4)'; for (let x = 0; x < w; x += 42) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); } for (let y = 0; y < h; y += 42) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); } }), 0.45);
      const gx = 1.75; this.malla(new THREE.SphereGeometry(0.29, 36, 26), tierra, gx, 0.92, 3.0, m).rotation.set(0.2, 1, 0.35);
      const an = this.malla(new THREE.TorusGeometry(0.33, 0.014, 10, 48), S.metal, gx, 0.92, 3.0, m); an.rotation.x = Math.PI / 2;
      this.malla(new THREE.TorusGeometry(0.325, 0.01, 10, 48), S.metal, gx, 0.92, 3.0, m);
      for (let i = 0; i < 3; i++) { const a = i * 2.094 + 0.5; this.caja(0.04, 0.9, 0.04, S.caja, gx + Math.cos(a) * 0.3, 0.45, 3 + Math.sin(a) * 0.3, { en: m }); }
      escalera(this.x(0) + P / 2, 2.55, S.tabla);
      // vitrinas: vidrio y junquillo de latón
      const vid = new THREE.MeshStandardMaterial({ color: '#eaf2ee', transparent: true, opacity: 0.07, roughness: 0.04, envMapIntensity: 1.6 });
      for (let i = 0; i < n; i++) { this.caja(this.iw, 1.7, 0.004, vid, this.x(i), 1.47, 0.345, { s: 0 }); for (const d of [-this.iw / 2 + 0.012, 0, this.iw / 2 - 0.012]) this.caja(0.012, 1.7, 0.014, S.metal, this.x(i) + d, 1.47, 0.35); }
      for (let i = 0; i <= n; i += 2) { const x = this.x(i) - P / 2; this.torno([[0.012, 0], [0.012, 0.08], [0.045, 0.1], [0.075, 0.2], [0.06, 0.24]], new THREE.MeshStandardMaterial({ color: '#fff1d6', emissive: S.noche, emissiveIntensity: N ? 2.2 : 0.7, side: THREE.DoubleSide }), x, 1.95, 0.52); this.caja(0.02, 0.02, 0.16, S.metal, x, 1.95, 0.45); }
    }
  }

  // ---------------------------------------------------------------- las placas de latón
  placas() {
    if (this.gp) { this.scene.remove(this.gp); this.gp.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) { o.material.map && o.material.map.dispose(); } }); }
    const g = (this.gp = new THREE.Group());
    this.scene.add(g);
    const S = this.S, Z = { clasica: 0.38, moderna: 0.36, alejandrina: 0.52, medieval: 0.52, antigua: 0.48 }[this.ambiente];
    for (let i = 0; i < this.n; i++) {
      const s = this.secs[i];
      const libre = !s && i === this.secs.length;
      if (!s && !libre) continue;
      const c = document.createElement('canvas'); c.width = 768; c.height = 128;
      const k = c.getContext('2d');
      const d = k.createLinearGradient(0, 0, 0, 128);
      d.addColorStop(0, '#e9cd8d'); d.addColorStop(0.5, '#c79d50'); d.addColorStop(1, '#a87d36');
      k.fillStyle = d; k.fillRect(0, 0, 768, 128);
      k.fillStyle = '#f6f0e0'; k.fillRect(34, 13, 700, 102);
      k.fillStyle = '#7d5a22'; for (const x of [17, 751]) { k.beginPath(); k.arc(x, 64, 7, 0, 7); k.fill(); }
      const t = s ? s.nombre : 'Sección nueva';
      k.fillStyle = s ? '#0d0a07' : '#4a4234'; k.textAlign = 'center'; k.textBaseline = 'middle';
      let px = 82; do { k.font = `${s ? '' : 'italic '}${px}px "Folio Serif", Georgia, serif`; px -= 4; } while (k.measureText(t).width > 660 && px > 24);
      k.lineWidth = 2.4; k.strokeStyle = k.fillStyle; k.strokeText(t, 384, 68); // la letra es fina: de lejos necesita cuerpo
      k.fillText(t, 384, 68);
      const m = new THREE.CanvasTexture(c); m.colorSpace = THREE.SRGBColorSpace; m.anisotropy = 8;
      const p = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.17, 0.014), new THREE.MeshStandardMaterial({ map: m, roughness: 0.55, emissive: '#fff', emissiveMap: m, color: this.noche ? '#ffffff' : '#d9d4c8', emissiveIntensity: this.noche ? 0.25 : 0 }));
      p.position.set(this.x(i), S.placaY, Z); p.castShadow = false;
      g.add(p);
    }
  }

  // ---------------------------------------------------------------- los libros
  ponerLibros() {
    const viejos = new Map((this.lib || []).map((l) => [l.b.id, l]));
    const lib = [];
    const sel = this.libro;
    this.estantes.forEach((es, i) => es.forEach((fila, e) => fila.forEach((b) => {
      const v = viejos.get(b.id);
      const l = { b, i, e, j: 0, g: b.grueso, x: 0, y: this.yEst(e), z: 0.31 - Sala.azar(b.id + 'z')() * 0.012 };
      if (v) { l.ax = v.ax; l.ay = v.ay; l.az = v.az; }
      lib.push(l);
    })));
    this.lib = lib;
    this.porId = new Map(lib.map((l) => [l.b.id, l]));
    this.acomodar();
    for (const l of lib) if (l.ax === undefined) { l.ax = l.x; l.ay = l.y + (viejos.size ? 0.05 : 0); l.az = l.z + (viejos.size ? 0.1 : 0); }
    if (!this.geoLomo) {
      // caja con el lomo curvo: el frente mira a la cámara
      const f = new THREE.Shape(); f.moveTo(-0.5, -1);
      f.lineTo(-0.5, -0.05); f.quadraticCurveTo(-0.46, -0.012, -0.3, 0); f.quadraticCurveTo(0, 0.025, 0.3, 0); f.quadraticCurveTo(0.46, -0.012, 0.5, -0.05); f.lineTo(0.5, -1);
      const g = new THREE.ExtrudeGeometry(f, { depth: 1, bevelEnabled: false, curveSegments: 6 });
      g.rotateX(-Math.PI / 2); // la altura pasa a y; el lomo, a +z
      g.scale(1, 1, -1);
      const ix = g.index; if (!ix) { const p = g.attributes.position.array; for (let a = 0; a < p.length; a += 9) for (let q = 0; q < 3; q++) { const t = p[a + 3 + q]; p[a + 3 + q] = p[a + 6 + q]; p[a + 6 + q] = t; } }
      g.computeVertexNormals();
      this.geoLomo = g;
      const t = this.textura('nervios', 32, 256, (k, w, h) => {
        k.fillStyle = '#fff'; k.fillRect(0, 0, w, h);
      });
      this.matLomo = new THREE.MeshStandardMaterial({ roughness: 0.72 });
      // filetes dorados, dibujados por altura en el propio sombreador
      this.matLomo.onBeforeCompile = (s) => {
        s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvP = position;');
        s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;').replace('#include <color_fragment>', `#include <color_fragment>
          float h = vP.y; float fil = step(abs(h-.1),.006)+step(abs(h-.125),.0035)+step(abs(h-.9),.006)+step(abs(h-.875),.0035);
          float fr = step(-.12, vP.z);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.72,.5,.2), clamp(fil,0.,1.)*fr*.85);
          diffuseColor.rgb *= mix(1., .62 + .38*smoothstep(.5,.2,abs(vP.x)), fr);`);
      };
    }
    for (const m of [this.im, this.ip]) if (m) { this.scene.remove(m); m.dispose(); }
    const im = (this.im = new THREE.InstancedMesh(this.geoLomo, this.matLomo, Math.max(1, lib.length)));
    const ip = (this.ip = new THREE.InstancedMesh(this.geoHoja ||= new THREE.BoxGeometry(1, 1, 1), this.matHoja ||= this.liso('#efe4cb', 0.95), Math.max(1, lib.length)));
    im.count = ip.count = lib.length;
    const c = new THREE.Color();
    lib.forEach((l, k) => im.setColorAt(k, c.set(l.b.tela)));
    im.castShadow = im.receiveShadow = true; ip.receiveShadow = true;
    im.frustumCulled = ip.frustumCulled = false;
    this.scene.add(im, ip);
    if (this.quieto || !viejos.size) lib.forEach((l) => { l.ax = l.x; l.ay = l.y; l.az = l.z; });
    this.colocar();
    this.rotulos();
    this.moviendo = true;
  }
  /** Dónde queda cada libro de un estante: { b, x, g }, con x en el centro del lomo. `h` abre sitio para el que se lleva. */
  disponer(i, e, h) {
    const enMano = this.mano && this.mano.p && this.mano.b;
    const vista = i === this.sec && e === this.est && this.nivel >= 2 ? this.ordenar(this.estantes[i][e]) : this.estantes[i][e];
    const f = vista.filter((b) => b !== enMano).map((b) => ({ b, a: this.orden === 'mio' || this.nivel < 2 ? this.aire[b.id] || 0 : 0 }));
    if (h) { if (f[h.j]) f[h.j].a = h.resto; f.splice(h.j, 0, { b: enMano, a: h.aire }); }
    const util = this.iw - 0.04, W = f.reduce((q, o) => q + o.b.grueso + 0.0015, 0), A = f.reduce((q, o) => q + o.a, 0);
    const k = Math.min(1, util / W), ka = A ? Math.max(0, Math.min(1, (util - W) / A)) : 0;
    let x = this.x(i) - util / 2;
    return f.map((o) => { x += o.a * ka; const g = o.b.grueso * k, r = { b: o.b, x: x + g / 2, g }; x += g + 0.0015; return r; });
  }
  acomodar() {
    const h = this.mano && this.mano.h;
    this.estantes.forEach((es, i) => es.forEach((_, e) => this.disponer(i, e, h && h.i === i && h.e === e ? h : null).forEach((o, j) => {
      const l = this.porId.get(o.b.id);
      l.x = o.x; l.g = o.g; l.j = j;
    })));
    this.moviendo = true;
  }

  // ---------------------------------------------------------------- colocar a mano
  /** El hueco que hay bajo el puntero: librero, estante, entre qué libros y con cuánto aire a la izquierda. */
  huecoEn(p) {
    const i = Math.round(p.x / this.paso + (this.n - 1) / 2);
    if (i < 0 || i >= this.secs.length || Math.abs(p.x - this.x(i)) > this.paso / 2) return null;
    let e = -1;
    for (let k = 0; k < (this.altos[i] ? 9 : 5); k++) if (p.y >= this.yEst(k) - 0.03 && p.y < this.yEst(k) + 0.31) e = k;
    if (e < 0) return null;
    const b = this.mano.b, util = this.iw - 0.04, izq = this.x(i) - util / 2, f = this.disponer(i, e, null);
    if (f.reduce((q, o) => q + o.b.grueso, b.grueso) > util / 0.84) return { lleno: true, i, e };
    let j = 0;
    while (j < f.length && f[j].x < p.x) j++;
    const ini = j ? f[j - 1].x + f[j - 1].g / 2 + 0.0015 : izq, fin = f[j] ? f[j].x - f[j].g / 2 : izq + util;
    const sitio = fin - ini;
    let aire = Math.max(0, Math.min(p.x - b.grueso / 2 - ini, sitio - b.grueso - 0.0015));
    if (aire < 0.022) aire = 0; // cerca del vecino, se apoya en él
    return { i, e, j, aire, resto: f[j] ? Math.max(0, sitio - aire - b.grueso - 0.0015) : 0, tras: j ? f[j - 1].b.id : null, antes: f[j] ? f[j].b.id : null };
  }
  tomar(b, llevar) {
    this.orden = 'mio';
    this.sobre = null;
    this.mano = { b, llevar: !!llevar, p: null, h: null };
    if (llevar) this.a({ nivel: 1 }); else { this.ponerLibros(); this.avisar(); }
    this.lienzo.style.cursor = 'grabbing';
  }
  seguir(e) {
    const c = this.lienzo.getBoundingClientRect(), m = this.mano;
    this.raton = { clientX: e.clientX, clientY: e.clientY };
    this.rayo.setFromCamera(new THREE.Vector2(((e.clientX - c.left) / c.width) * 2 - 1, 1 - ((e.clientY - c.top) / c.height) * 2), this.cam);
    const p = this.rayo.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -0.4), new THREE.Vector3());
    if (!p) return;
    m.p = { x: p.x, y: p.y - m.b.alto / 2 };
    const h = this.huecoEn(p);
    m.lleno = !!(h && h.lleno);
    m.h = m.lleno ? null : h;
    this.acomodar();
    this.pintar();
    this.borde(e, c);
  }
  /** Con el libro en la mano, quedarse en el borde lleva al librero o al estante de al lado. */
  borde(e, c) {
    const x = e.clientX - c.left, y = e.clientY - c.top;
    let d = null;
    if (!this.mano.llevar) {
      if (this.nivel === 2 && y < 64) d = ['v', -1]; else if (this.nivel === 2 && y > c.height - 64) d = ['v', 1];
      else if (x < 44) d = ['h', -1]; else if (x > c.width - 44) d = ['h', 1];
    }
    const k = d ? d.join() : '';
    if (k === this.enBorde) return;
    this.enBorde = k;
    clearInterval(this.relojBorde);
    if (d) this.relojBorde = setInterval(() => {
      if (!this.mano) return clearInterval(this.relojBorde);
      if (d[0] === 'v') this.vecino(d[1]);
      else if (this.nivel === 2 && this.limE > 0.05 && Math.abs(this.panE + d[1] * 0.3) < this.limE + 0.29) { this.panE += d[1] * 0.3; this.ir(); }
      else { const s = this.sec + d[1]; if (s >= 0 && s < this.secs.length) this.a(this.nivel === 2 ? { sec: s, est: Math.min(this.est, this.altos[s] ? 8 : 4) } : { sec: s }); }
    }, 650);
  }
  soltar(cancela) {
    const m = this.mano;
    if (!m) return;
    clearInterval(this.relojBorde); this.enBorde = '';
    this.mano = null;
    this.lienzo.style.cursor = 'default';
    const h = !cancela && m.h;
    if (h) {
      this.fuente.colocar({ b: m.b, vano: this.secs[h.i], est: h.e, tras: h.tras, antes: h.antes, aire: h.aire, resto: h.resto });
      this.montar(false);
    }
    this.ponerLibros();
    this.pintar();
    this.avisar();
    if (h) this.avisos.puesto && this.avisos.puesto({ libro: m.b, seccion: this.secs[h.i].nombre, est: h.e + 1, lugar: h.j + 1 });
    else if (m.lleno && !cancela) this.avisos.lleno && this.avisos.lleno();
  }
  ordenar(f) {
    const o = this.orden, c = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
    const lim = (t) => t.replace(/^(el|la|los|las|un|una|the|an?)\s+/i, '');
    const ap = (b) => b.apellido;
    const luz = (h) => { const q = {}; new THREE.Color(h).getHSL(q); return q.s < 0.2 ? 2 + q.l : q.h; };
    if (o === 'mio') return f;
    return [...f].sort((a, b) => (o === 'titulo' ? 0 : o === 'autor' ? c.compare(ap(a), ap(b)) : luz(a.tela) - luz(b.tela)) || c.compare(lim(a.titulo), lim(b.titulo)));
  }
  colocar() {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
    let mueve = false;
    this.lib.forEach((l, k) => {
      const saca = this.nivel === 2 && this.sobre === l.b.id ? 0.045 : 0;
      const en = this.mano && this.mano.b === l.b ? this.mano : null;
      const t = en ? (en.p ? [en.p.x, en.p.y, 0.4] : [l.x, l.y + 0.012, l.z + 0.07]) : [l.x, l.y, l.z + saca];
      ['ax', 'ay', 'az'].forEach((a, j) => { const d = t[j] - l[a]; if (Math.abs(d) > 0.0004) { l[a] += this.quieto ? d : d * (en ? 0.5 : 0.2); mueve = true; } else l[a] = t[j]; });
      const v = en && en.llevar && this.nivel === 0 ? 0 : this.nivel === 3 && this.libro && this.libro.id === l.b.id ? 0 : 1;
      this.im.setMatrixAt(k, m.compose(p.set(l.ax, l.ay + 0.0005, l.az), q, s.set(l.g * v, l.b.alto * v, l.b.fondo * v)));
      this.ip.setMatrixAt(k, m.compose(p.set(l.ax, l.ay + l.b.alto / 2 + 0.0005, l.az - l.b.fondo * 0.55), q, s.set(l.g * 0.78 * v, l.b.alto * 1.004 * v, l.b.fondo * 0.86 * v)));
      if (l.rot) { l.rot.position.set(l.ax, l.ay + l.b.alto / 2, l.az + 0.0068 * (l.b.fondo / 0.18)); l.rot.visible = !!v; }
    });
    this.im.instanceMatrix.needsUpdate = this.ip.instanceMatrix.needsUpdate = true;
    return mueve;
  }
  /** Los títulos: sólo se escriben los del librero o estante que se está mirando. */
  rotulos() {
    if (this.gr) { this.scene.remove(this.gr); this.gr.traverse((o) => o.geometry && o.geometry.dispose()); this.trot && this.trot.dispose(); this.gr = null; }
    this.lib.forEach((l) => (l.rot = null));
    if (this.nivel < 1) return;
    const cerca = this.lib.filter((l) => (this.mano && this.mano.b === l.b) || l.i === this.sec && (this.nivel === 1 || Math.abs(l.e - this.est) <= 1));
    if (!cerca.length) return;
    const g = (this.gr = new THREE.Group());
    this.scene.add(g);
    const fino = this.nivel > 1, w = fino ? 680 : 340, h = fino ? 92 : 46, col = fino ? 6 : 6, fil = Math.ceil(cerca.length / col);
    const c = document.createElement('canvas'); c.width = w * col; c.height = Math.max(h, h * fil);
    const k = c.getContext('2d');
    k.textBaseline = 'middle';
    const t = (this.trot = new THREE.CanvasTexture(c)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16;
    const mat = new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.45, emissive: '#fff', emissiveMap: t, emissiveIntensity: this.noche ? 0.28 : 0.1, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
    cerca.forEach((l, q) => {
      const cx = (q % col) * w, cy = Math.floor(q / col) * h;
      k.save(); k.beginPath(); k.rect(cx, cy, w, h); k.clip();
      k.fillStyle = l.b.tinta;
      const nom = l.b.titulo, ap = l.b.apellido;
      let px = h * 0.62; const lim = w * 0.66;
      do { k.font = `${px}px "Folio Serif", Georgia, serif`; px -= 1; } while (k.measureText(nom).width > lim && px > h * 0.3);
      k.textAlign = 'left'; k.fillText(nom, cx + w * 0.03, cy + h / 2, lim);
      k.globalAlpha = 0.85; k.font = `italic ${h * 0.4}px "Folio Serif", Georgia, serif`; k.textAlign = 'right'; k.fillText(ap, cx + w * 0.97, cy + h / 2, w * 0.27);
      k.restore();
      const ge = new THREE.PlaneGeometry(l.b.alto * 0.7, l.g * 0.86);
      const u = ge.attributes.uv; const ratio = Math.min(1, (l.g * 0.86) / (l.b.alto * 0.7) / (h / w));
      // si el lomo es más ancho que la tira, la letra conserva su proporción
      const alto = (l.b.alto * 0.7 * h) / w; if (alto < l.g * 0.86) ge.scale(1, alto / (l.g * 0.86), 1);
      for (let a = 0; a < 4; a++) u.setXY(a, (cx + u.getX(a) * w) / c.width, 1 - (cy + h * (0.5 + (0.5 - u.getY(a)) * ratio)) / c.height);
      const m = new THREE.Mesh(ge, mat);
      m.rotation.z = -Math.PI / 2;
      l.rot = m; g.add(m);
    });
    this.colocar();
  }

  /** El libro elegido sale del estante, gira y muestra su tapa. */
  sacar() {
    if (this.tomo) { this.scene.remove(this.tomo); this.tomo.traverse((o) => o.geometry && o.geometry.dispose()); this.tomo = null; }
    if (this.nivel !== 3 || !this.libro) return;
    const b = this.libro, l = this.porId.get(b.id), g = new THREE.Group();
    const W = b.ancho, A = b.alto, T = b.grueso;
    const c = document.createElement('canvas'); c.width = Math.round((1000 * W) / A); c.height = 1000;
    const k = c.getContext('2d'), z = Sala.azar(b.id), tinta = b.tinta;
    k.save(); k.scale(c.width / 680, 1);
    k.fillStyle = b.tela; k.fillRect(0, 0, 680, 1000);
    for (let i = 0; i < 9000; i++) { k.globalAlpha = z() * 0.07; k.fillStyle = z() > 0.5 ? '#fff' : '#000'; z() > 0.5 ? k.fillRect(z() * 680, z() * 1000, 1, 5) : k.fillRect(z() * 680, z() * 1000, 5, 1); }
    k.globalAlpha = 1; k.strokeStyle = k.fillStyle = tinta; k.lineWidth = 5; k.strokeRect(54, 48, 580, 904); k.lineWidth = 1.6; k.strokeRect(68, 62, 552, 876);
    k.fillStyle = 'rgba(0,0,0,.16)'; k.fillRect(26, 0, 7, 1000); k.fillStyle = tinta; k.textAlign = 'center';
    k.font = 'italic 38px "Folio Serif", Georgia, serif'; k.fillText(b.autor, 344, 170, 500);
    let px = 92; const pal = b.titulo.split(' '); let ls;
    do { k.font = `${px}px "Folio Serif", Georgia, serif`; ls = []; let a = ''; for (const p of pal) { if (a && k.measureText(a + ' ' + p).width > 480) { ls.push(a); a = p; } else a = a ? a + ' ' + p : p; } ls.push(a); px -= 4; } while ((ls.length > 4 || ls.some((q) => k.measureText(q).width > 490)) && px > 40);
    ls.forEach((q, i) => k.fillText(q, 344, 400 + (i - (ls.length - 1) / 2) * px * 1.15));
    k.save(); k.translate(344, 800); k.lineWidth = 2; for (let i = 0; i < 12; i++) { k.rotate(Math.PI / 6); k.beginPath(); k.ellipse(0, -30, 7, 24, 0, 0, 7); k.stroke(); } k.restore();
    k.restore();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16;
    // la tapa de verdad, si el libro la lleva por fuera
    if (b.tapa) b.tapa().then((im) => { if (!im || !this.tomo || this.libro.id !== b.id) return; k.setTransform(1, 0, 0, 1, 0, 0); k.globalAlpha = 1; k.drawImage(im, 0, 0, c.width, c.height); t.needsUpdate = true; this.pintar(); }).catch(() => {});
    const tapa = new THREE.MeshStandardMaterial({ map: t, roughness: 0.75, color: '#d2cdc4' }), tela = this.liso(b.tela, 0.72), hoja = this.liso('#efe4cb', 0.95);
    const e = 0.0028;
    const add = (w, h, d, m, x, y, zz) => { const q = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); q.position.set(x, y, zz); g.add(q); return q; };
    add(W, A, e, [tela, tela, tela, tela, tapa, tela], 0, 0, T / 2 - e / 2);
    add(W, A, e, tela, 0, 0, -T / 2 + e / 2);
    add(W - 0.006, A - 0.007, T - 2 * e, hoja, -0.002, 0, 0);
    const lomo = this.malla(new THREE.CylinderGeometry(T / 2, T / 2, A, 24, 1, false, Math.PI, Math.PI), tela, -W / 2, 0, 0, g); lomo.scale.x = 0.35;
    this.tomo = g; this.tomoT = this.quieto ? 1 : 0; this.tomoL = l;
    this.scene.add(g);
    this.posTomo();
  }
  posTomo() {
    const l = this.tomoL, t = this.tomoT, u = t * t * (3 - 2 * t), b = this.libro;
    const v = this.vistaLibro(l);
    const a = new THREE.Vector3(l.x, l.y + b.alto / 2, l.z - b.alto * 0.34), z = new THREE.Vector3(v.x, v.y, v.z);
    this.tomo.position.lerpVectors(a, z, u); this.tomo.position.z += Math.sin(u * Math.PI) * 0.05;
    this.tomo.rotation.y = (1 - u) * (Math.PI / 2) + u * 0.2;
  }

  // ---------------------------------------------------------------- el recorrido
  dist(w, h) { const t = Math.tan((this.cam.fov * Math.PI) / 360); return Math.max(w / 2 / (t * this.cam.aspect), h / 2 / t); }
  vistaLibro(l) { return { x: l.x, y: this.yEst(l.e) + 0.15, z: 0.62 }; }
  ir(ya) {
    const a = this.cam.aspect, t = Math.tan((this.cam.fov * Math.PI) / 360), O = this.ojoA, M = this.miraA;
    const x = this.x(this.sec), alt = this.est >= 5;
    this.limPan = 0;
    if (this.nivel === 0) {
      const dH = (this.H * 1.42) / 2 / t, dW = (this.ancho * 1.16) / 2 / (t * a);
      const d = Math.min(Math.max(dW, dH * 0.74), a < 1 ? dH * 0.8 : dH * 1.08);
      const vis = 2 * d * t * a;
      this.limPan = Math.max(0, (this.ancho - vis) / 2);
      this.pan = Math.max(-this.limPan, Math.min(this.limPan, this.pan));
      O.set(this.pan, 1.75, d + 0.3); M.set(this.pan, this.H * 0.44, 0);
    } else if (this.nivel === 1) {
      const pl = this.altos[this.sec], h = pl ? 5.1 : 3.15;
      const d = this.dist(1.5, h * (a < 1 ? 1.3 : 1.18));
      O.set(x, pl ? 2.3 : 1.55, d + 0.33); M.set(x, pl ? 2.45 : 1.62, 0.3);
    } else {
      const y = this.yEst(this.est) + 0.14, d = a < 1 ? this.dist(0.6, 0.62) : this.dist(1.26, 0.62);
      if (this.nivel === 2) {
        // en vertical el estante no cabe entero: se recorre con el dedo
        this.limE = Math.max(0, (1.26 - 2 * d * t * a) / 2);
        if (this.panE === null) this.panE = -this.limE;
        this.panE = Math.max(-this.limE, Math.min(this.limE, this.panE));
        O.set(x + this.panE, y + 0.06, d + 0.33); M.set(x + this.panE, y - 0.02, 0.3);
      }
      else {
        const l = this.porId.get(this.libro.id), v = this.vistaLibro(l), b = this.libro, an = a > 1.1;
        const q = an ? this.dist(b.ancho * 2.3, b.alto * 1.65) : this.dist(b.ancho * 1.5, b.alto * 2.3);
        const dx = an ? q * t * a * 0.3 : 0, dy = an ? 0 : -q * t * 0.36;
        O.set(v.x + dx, v.y + dy + 0.01, v.z + q); M.set(v.x + dx, v.y + dy, v.z);
      }
    }
    if (ya || this.quieto) { this.ojo.copy(O); this.mira.copy(M); }
    this.pintar();
  }
  estado() {
    const s = this.secs[this.sec], l = this.libro && this.porId.get(this.libro.id);
    return { nivel: this.nivel, sec: this.sec, est: this.est, seccion: s, libro: this.libro, lugar: l && this.estantes[l.i] ? this.estantes[l.i][l.e].indexOf(l.b) + 1 : 0, secs: this.secs.map((q, i) => ({ ...q, n: this.estantes[i].reduce((a, f) => a + f.length, 0), filas: this.estantes[i].map((f) => f.length) })), n: this.lib.length, libreros: this.n, planta: this.planta, orden: this.orden, noche: this.noche, ambiente: this.ambiente, mano: this.mano && this.mano.llevar ? this.mano.b : null };
  }
  avisar() { this.avisos.cambio && this.avisos.cambio(this.estado()); }
  /** Ir a un nivel: { nivel, sec, est, libro }. */
  a(d) {
    const antes = this.nivel;
    if (this.nivel < 2 || 'est' in d) this.panE = d.libro ? this.panE : null;
    Object.assign(this, d);
    if (this.nivel < 2) this.orden = 'mio';
    if (this.nivel < 3) this.libro = null;
    this.sobre = null;
    this.muebles.visible = this.nivel === 0;
    if (this.esc) this.esc.visible = this.nivel === 0;
    this.ponerLibros();
    this.sacar();
    if (antes !== this.nivel) this.r.shadowMap.needsUpdate = true;
    this.ir();
    this.avisar();
  }
  volver() { if (this.nivel) this.a({ nivel: this.nivel - 1 }); }
  poner(d) {
    Object.assign(this, d);
    if ('ambiente' in d || 'noche' in d) { this.esc = null; }
    const n0 = this.n;
    this.montar(false);
    if (this.sec >= this.secs.length) { this.sec = 0; this.nivel = 0; }
    this.muebles.visible = this.nivel === 0;
    if (this.esc) this.esc.visible = this.nivel === 0;
    this.sacar();
    this.ir();
    this.avisar();
  }
  // ---------------------------------------------------------------- dedos y ratón
  bajo(e) {
    const c = this.lienzo.getBoundingClientRect();
    this.rayo.setFromCamera(new THREE.Vector2(((e.clientX - c.left) / c.width) * 2 - 1, 1 - ((e.clientY - c.top) / c.height) * 2), this.cam);
    if (this.nivel === 0) { const h = this.rayo.intersectObjects(this.zonas)[0]; return h ? { i: h.object.userData.i } : null; }
    // en el librero y el estante basta con cortar el plano de los lomos
    const p = this.rayo.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -0.31), new THREE.Vector3());
    if (!p) return null;
    const i = Math.round(p.x / this.paso + (this.n - 1) / 2);
    let est = -1;
    for (let k = 0; k < 9; k++) if (p.y >= this.yEst(k) - 0.02 && p.y < this.yEst(k) + 0.32) est = k;
    const l = this.lib.find((q) => q.i === i && q.e === est && Math.abs(p.x - q.x) <= q.g / 2 + 0.001 && p.y < q.y + q.b.alto + 0.01);
    return { i, est, l };
  }
  escuchar() {
    const c = this.lienzo;
    let ini = null, mov = false, pulso = 0;
    // con ratón se arrastra sin más; con el dedo se mantiene pulsado, porque deslizar ya sirve para pasearse
    const toque = (e) => {
      ini.dedo = e.pointerType === 'touch';
      const b = !this.mano && (this.nivel === 1 || this.nivel === 2) && this.bajo(e);
      ini.l = b && b.l;
      clearTimeout(pulso);
      if (ini.l && ini.dedo) { const q = { clientX: e.clientX, clientY: e.clientY }; pulso = setTimeout(() => { if (ini && !mov) { this.tomar(ini.l.b); this.seguir(q); } }, 330); }
    };
    c.addEventListener('pointerdown', (e) => { ini = { x: e.clientX, y: e.clientY, pan: this.pan, panE: this.panE }; mov = false; toque(e); c.setPointerCapture && c.setPointerCapture(e.pointerId); });
    c.addEventListener('pointermove', (e) => {
      if (ini) {
        const dx = e.clientX - ini.x;
        if (this.mano && !this.mano.llevar) { this.seguir(e); return; }
        if (Math.abs(dx) + Math.abs(e.clientY - ini.y) > 8) { mov = true; clearTimeout(pulso); }
        if (mov && ini.l && !ini.dedo) { this.tomar(ini.l.b); this.seguir(e); return; }
        if (mov && this.nivel === 0 && this.limPan) { this.pan = ini.pan - (dx / c.clientWidth) * 2 * this.ojoA.z * Math.tan((this.cam.fov * Math.PI) / 360) * this.cam.aspect; this.ir(); }
        if (mov && this.nivel === 2 && this.limE) { this.panE = ini.panE - (dx / c.clientWidth) * 2 * (this.ojoA.z - 0.33) * Math.tan((this.cam.fov * Math.PI) / 360) * this.cam.aspect; this.ir(); }
        return;
      }
      if (this.mano && this.nivel) { this.seguir(e); return; }
      const b = this.bajo(e);
      let sobre = null, mano = false;
      if (b && this.nivel === 0) mano = b.i <= this.secs.length;
      else if (b && this.nivel === 1) mano = b.i === this.sec && b.est >= 0;
      else if (b && this.nivel === 2) { mano = !!b.l && b.l.e === this.est; sobre = mano ? b.l.b.id : null; }
      c.style.cursor = mano ? (this.nivel === 2 ? 'grab' : 'pointer') : 'default';
      if (sobre !== this.sobre) { this.sobre = sobre; this.moviendo = true; this.pintar(); }
    });
    c.addEventListener('pointerup', (e) => {
      const s = ini; ini = null;
      clearTimeout(pulso);
      if (!s) return;
      if (this.mano && !this.mano.llevar) { this.soltar(); return; }
      if (this.mano && this.nivel && !mov) { this.seguir(e); if (this.mano.h) this.soltar(); else if (this.mano.lleno) this.avisos.lleno && this.avisos.lleno(); return; }
      const dx = e.clientX - s.x, dy = e.clientY - s.y;
      if (mov) {
        // deslizar: al librero de al lado, o al estante de arriba o abajo
        if (this.nivel === 1 && Math.abs(dx) > 50) this.vecino(dx < 0 ? 1 : -1);
        else if (this.nivel === 2 && Math.abs(dy) > 50 && Math.abs(dy) > Math.abs(dx)) this.vecino(dy < 0 ? 1 : -1);
        return;
      }
      const b = this.bajo(e);
      if (!b) return;
      if (this.nivel === 0) { if (b.i < this.secs.length) this.a({ nivel: 1, sec: b.i }); else if (b.i === this.secs.length) this.avisos.nueva && this.avisos.nueva(); }
      else if (this.nivel === 1) { if (b.i !== this.sec) { if (b.i >= 0 && b.i < this.secs.length) this.a({ sec: b.i }); } else if (b.est >= 0 && (b.est < 5 || this.altos[this.sec])) this.a({ nivel: 2, est: b.est }); }
      else if (this.nivel === 2) { if (b.l && b.l.e === this.est) this.a({ nivel: 3, libro: b.l.b }); else if (b.i === this.sec && b.est >= 0 && b.est !== this.est && (b.est < 5 || this.altos[this.sec])) this.a({ est: b.est }); }
      else this.volver();
    });
    c.addEventListener('pointercancel', () => { ini = null; clearTimeout(pulso); if (this.mano && !this.mano.llevar) this.soltar(true); });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('wheel', (e) => { if (this.nivel === 0 && this.limPan) { this.pan += (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * 0.003; this.ir(); } }, { passive: true });
  }
  vecino(d) {
    if (this.nivel === 0) { this.pan += d * this.paso; this.ir(); }
    else if (this.nivel === 1) { const s = this.sec + d; if (s >= 0 && s < this.secs.length) this.a({ sec: s }); }
    else {
      const orden = this.altos[this.sec] ? [8, 7, 6, 5, 0, 1, 2, 3, 4] : [0, 1, 2, 3, 4];
      const k = orden.indexOf(this.est) + d;
      if (this.nivel === 2) { if (k >= 0 && k < orden.length) this.a({ est: orden[k] }); }
      else { const f = this.lib.filter((l) => l.i === this.sec && l.e === this.est), j = f.findIndex((l) => l.b.id === this.libro.id) + d; if (f[j]) this.a({ libro: f[j].b }); }
    }
  }

  // ---------------------------------------------------------------- dibujar
  medir() {
    const c = this.lienzo, w = c.clientWidth || 1280, h = c.clientHeight || 800;
    this.r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.r.setSize(w, h, false);
    this.cam.aspect = w / h;
    this.cam.updateProjectionMatrix();
    if (this.g) this.ir(true);
  }
  pintar() { if (!this.pedido) this.pedido = requestAnimationFrame((t) => this.cuadro(t)); }
  cuadro(t) {
    this.pedido = 0;
    const dt = Math.min(0.05, (t - (this.antes || t)) / 1000 || 0.016);
    this.antes = t;
    let sigue = false;
    const k = 1 - Math.exp(-dt * 4.6);
    if (this.ojo.distanceTo(this.ojoA) + this.mira.distanceTo(this.miraA) > 0.0015) { this.ojo.lerp(this.ojoA, k); this.mira.lerp(this.miraA, k); sigue = true; }
    else { this.ojo.copy(this.ojoA); this.mira.copy(this.miraA); }
    if (sigue && this.mano && this.mano.p && this.raton) this.seguir(this.raton);
    if (this.moviendo) { this.moviendo = this.colocar(); if (this.moviendo) sigue = true; else this.r.shadowMap.needsUpdate = true; }
    if (this.tomo && this.tomoT < 1) { this.tomoT = Math.min(1, this.tomoT + dt * 1.5); this.posTomo(); sigue = true; }
    this.cam.position.copy(this.ojo); this.cam.lookAt(this.mira);
    this.r.render(this.scene, this.cam);
    if (sigue) this.pintar(); else this.antes = 0;
  }
  cerrar() { clearInterval(this.relojBorde); cancelAnimationFrame(this.pedido); this.r.dispose(); }
}
