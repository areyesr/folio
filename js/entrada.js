// La entrada de Bibliotheca: la sala (sala.js) por encima del estante de siempre. Aquí se decide qué libro va en qué
// sitio, y están los controles que la rodean.
//
// Las secciones son «tus estantes» de Folio (arrange.js), así que las copias de seguridad y el resto de la aplicación
// las conocen. El lugar exacto de un libro va con sus datos:
//
//   meta.lugar = { sec, est, n, aire }   sección, estante (9 por librero: 5 abajo y 4 en la galería; del 9 en adelante,
//                                        en el librero siguiente de la misma sección), puesto y espacio a la izquierda
//
// Un libro que todavía no tiene lugar recibe uno la primera vez que se ve, y desde entonces sólo lo mueve su dueño.

import { Sala } from './sala.js';
import { ICON } from './icons.js';
import { authorName } from './arrange.js';
import { clamp } from './anim.js';
import { $, esc } from './ui-common.js';
import * as store from './store.js';

const AMBIENTES = [['clasica', 'Clásica'], ['moderna', 'Moderna'], ['alejandrina', 'Alejandrina'], ['medieval', 'Medieval'], ['antigua', 'Antigua']];
const ORDENES = [['mio', 'Mi orden'], ['titulo', 'Título'], ['autor', 'Autor'], ['color', 'Color']];
const POR_LIBRERO = 9;
const CABE = 1.12; // metros de lomos en un estante
const TANDA = 6; // los libros nuevos se reparten por tandas, para que ningún estante quede vacío
const ROMANO = ['', ' II', ' III', ' IV', ' V', ' VI', ' VII', ' VIII', ' IX', ' X'];
const SUELTOS = 'Por ordenar';

const leerPref = (k, v) => { try { return localStorage.getItem('folio.' + k) ?? v; } catch { return v; } };
const ponerPref = (k, v) => { try { localStorage.setItem('folio.' + k, v); } catch { /* no se recuerda */ } };
const cuantos = (n) => (n === 0 ? 'vacío' : n === 1 ? '1 libro' : `${n} libros`);

export class Entrada {
  constructor(app) {
    this.app = app;
    this.cache = new Map(); // id → el libro como lo ve la sala
    this.abierta = false;
    this.activa = leerPref('entrada', '1') === '1';
    this.antes = []; // lugares anteriores, para deshacer
    const amb = leerPref('ambiente', 'clasica');
    this.opciones = { ambiente: AMBIENTES.some((a) => a[0] === amb) ? amb : 'clasica', noche: leerPref('lamparas', '0') === '1' };
    this.construir();
  }

  // ---------------------------------------------------------------- de los datos de Folio a la sala
  libro(m) {
    let b = this.cache.get(m.id);
    if (!b) this.cache.set(m.id, (b = { id: m.id }));
    const asp = clamp(m.aspect || 0.7, 0.45, 1.5);
    b.meta = m;
    b.titulo = m.title || 'Sin título';
    b.autor = m.author || '';
    const a = b.autor && authorName(b.autor);
    b.apellido = a ? a.display : '';
    b.paginas = m.pages || 1;
    b.tela = (m.look && m.look.cloth) || '#6f2a2b';
    b.tinta = (m.look && m.look.accent) || '#f0d79c';
    // apaisado, más bajo; una hoja grande, más alto
    b.alto = asp > 1 ? 0.19 : clamp(0.2 + (((m.pageH || 700) - 500) / 350) * 0.07, 0.2, 0.285);
    b.ancho = b.alto * asp;
    b.fondo = clamp(b.ancho, 0.13, 0.22);
    b.grueso = clamp(0.02 + b.paginas * 0.00007, 0.024, 0.085);
    b.tapa = m.look && m.look.coverMode === 'image' ? () => store.getCover(m.id).then((x) => x && createImageBitmap(x)) : null;
    return b;
  }

  /** Las secciones, con «Por ordenar» al final si hay libros que no están en ninguna. */
  secciones() {
    const { shelves, metas } = this.app;
    const l = shelves.map((s) => ({ id: s.id, nombre: s.name }));
    if (metas.some((m) => !this.seccionDe(m))) l.push({ id: '', nombre: SUELTOS });
    return l;
  }
  seccionDe(m) {
    return m.shelf && this.app.shelves.some((s) => s.id === m.shelf) ? m.shelf : '';
  }

  leer() {
    const vanos = [], estantes = [], aire = {}, cambiados = [];
    for (const s of this.secciones()) {
      const filas = [];
      const fila = (e) => (filas[e] ||= []);
      const nuevos = [];
      for (const m of this.app.metas) {
        if (this.seccionDe(m) !== s.id) continue;
        if (m.lugar && m.lugar.sec === s.id) fila(m.lugar.est).push(m);
        else nuevos.push(m);
      }
      for (const f of filas) if (f) f.sort((a, b) => a.lugar.n - b.lugar.n || a.addedAt - b.addedAt);
      nuevos.sort((a, b) => a.addedAt - b.addedAt);
      for (const m of nuevos) {
        const e = this.sitioPara(filas, this.libro(m).grueso);
        const f = fila(e);
        m.lugar = { sec: s.id, est: e, n: f.length ? f[f.length - 1].lugar.n + 1 : 0, aire: 0 };
        f.push(m);
        cambiados.push(m);
      }
      const cuerpos = Math.max(1, Math.ceil(filas.length / POR_LIBRERO));
      for (let c = 0; c < cuerpos; c++) {
        vanos.push({ id: `${s.id}#${c}`, sec: s.id, cuerpo: c, nombre: s.nombre + (ROMANO[c] ?? ` ${c + 1}`) });
        estantes.push(Array.from({ length: POR_LIBRERO }, (_, e) => (filas[c * POR_LIBRERO + e] || []).map((m) => {
          if (m.lugar.aire) aire[m.id] = m.lugar.aire;
          return this.libro(m);
        })));
      }
    }
    if (cambiados.length) store.putBooks(cambiados).catch((e) => console.warn('lugar', e));
    return { vanos, estantes, aire };
  }

  /** El estante para un libro nuevo: el menos lleno de abajo; luego la galería; luego otro librero. */
  sitioPara(filas, grueso) {
    const lleno = (e) => (filas[e] || []).reduce((q, m) => q + this.libro(m).grueso + 0.0015 + (m.lugar.aire || 0), grueso) > CABE;
    for (let c = 0; ; c++)
      for (const [de, a] of [[0, 5], [5, 9]]) {
        let mejor = -1, tanda = Infinity;
        for (let k = de; k < a; k++) {
          const e = c * POR_LIBRERO + k, t = Math.floor((filas[e] || []).length / TANDA);
          if (!lleno(e) && t < tanda) { mejor = e; tanda = t; }
        }
        if (mejor >= 0) return mejor;
      }
  }

  /** Un libro puesto a mano. Los demás del estante conservan su orden. */
  colocar({ b, vano, est, tras, antes, aire, resto }) {
    const m = b.meta, e = vano.cuerpo * POR_LIBRERO + est;
    const f = this.app.metas.filter((x) => x !== m && x.lugar && x.lugar.sec === vano.sec && x.lugar.est === e && this.seccionDe(x) === vano.sec).sort((x, y) => x.lugar.n - y.lugar.n || x.addedAt - y.addedAt);
    let k = tras ? f.findIndex((x) => x.id === tras) + 1 : 0;
    if (tras && !k) k = f.length;
    const vecino = f[k] && f[k].id === antes ? f[k] : null;
    f.splice(k, 0, m);
    const tocados = new Set([m, ...f.filter((x, i) => x !== m && x.lugar.n !== i)]);
    if (vecino && (vecino.lugar.aire || 0) !== (resto || 0)) tocados.add(vecino);
    this.antes.push([...tocados].map((x) => ({ id: x.id, lugar: x.lugar ? { ...x.lugar } : null, shelf: x.shelf, shelfName: x.shelfName, section: x.section })));
    if (this.antes.length > 30) this.antes.shift();
    if (this.seccionDe(m) !== vano.sec) {
      const s = this.app.shelves.find((x) => x.id === vano.sec);
      m.shelf = s ? s.id : null;
      m.shelfName = s ? s.name : null;
      m.section = null; // (los apartados son de cada estante)
    }
    m.lugar = { sec: vano.sec, est: e, n: k, aire: aire || 0 };
    f.forEach((x, i) => { if (x !== m) x.lugar = { ...x.lugar, n: i }; });
    if (vecino) vecino.lugar.aire = resto || 0;
    this.guardar([...tocados]);
  }
  deshacer() {
    const v = this.antes.pop();
    if (!v) return;
    const l = [];
    for (const { id, ...x } of v) {
      const m = this.app.metas.find((y) => y.id === id);
      if (!m) continue;
      Object.assign(m, x);
      if (!x.lugar) delete m.lugar;
      l.push(m);
    }
    this.guardar(l);
    if (this.sala.nivel === 3) this.sala.a({ nivel: 2 });
    this.sala.refrescar();
  }
  guardar(metas) {
    store.putBooks(metas).catch((e) => { console.warn('lugar', e); this.decir('No se pudo guardar el cambio.'); });
    this.estanteViejo = true; // el otro estante se vuelve a poner cuando se mire
  }

  // ---------------------------------------------------------------- abrir, cerrar
  /** Al empezar, con la biblioteca ya leída. */
  iniciar() {
    if (this.activa) this.mostrar();
    else this.sincronizar();
  }
  mostrar(id = null) {
    const primera = !this.sala;
    if (!this.sala) {
      try {
        this.sala = new Sala(this.lienzo, this, {
          cambio: (e) => this.pintarControles(e),
          nueva: () => this.pedirNombre(),
          puesto: (q) => this.decir(`${q.libro.titulo}: ${q.seccion}, estante ${q.est}, lugar ${q.lugar}.`, true),
          lleno: () => this.decir('Ese estante está lleno. Prueba en otro.'),
        }, this.opciones);
        this.ro = new ResizeObserver(() => { if (this.abierta) { this.sala.medir(); this.pintarControles(this.sala.estado()); } });
        this.ro.observe(this.lienzo);
      } catch (err) {
        // sin una segunda superficie 3D queda el estante de siempre
        console.error('entrada', err);
        this.activa = false;
        this.raiz.hidden = true;
        this.sincronizar();
        return;
      }
    }
    this.app.ui.closePopovers();
    this.app.clearPeek();
    this.abierta = true;
    this.raiz.hidden = false;
    document.body.dataset.entrada = '';
    this.sala.medir();
    if (primera) this.sala.pan = -Infinity; // si la sala no cabe entera, se empieza por la primera sección
    this.sala.refrescar();
    if (id) this.irA(id);
    this.sincronizar();
  }
  ocultar() {
    if (!this.abierta) return;
    if (this.sala.mano) this.sala.soltar(true);
    this.abierta = false;
    this.raiz.hidden = true;
    this.callar();
    delete document.body.dataset.entrada;
    if (this.estanteViejo) {
      this.estanteViejo = false;
      this.app.arrange(this.app.currentMeta() && this.app.currentMeta().id);
    }
    this.sincronizar();
    this.app.invalidate();
  }
  /** Entre la sala y el estante de siempre, y se recuerda. */
  cambiar(on) {
    this.activa = on;
    ponerPref('entrada', on ? '1' : '0');
    if (on) this.mostrar();
    else this.ocultar();
  }
  sincronizar() {
    this.irSala.hidden = this.abierta;
  }
  /** Los libros cambiaron por otro lado (llegaron nuevos, se quitó uno, otro nombre). */
  refrescar() {
    if (this.abierta) this.sala.refrescar();
  }
  irA(id) {
    const l = this.sala.porId.get(id);
    if (l) this.sala.a({ nivel: 3, sec: l.i, est: l.e, libro: l.b });
  }
  /** La sección en la que se está: ahí llegan los PDF que se añadan. */
  seccionActual() {
    const v = this.sala.nivel > 0 && this.sala.secs[this.sala.sec];
    return v && v.sec ? v.sec : null;
  }
  tecla(e) {
    const s = this.sala, k = e.key, en = e.target && e.target.tagName;
    if (en === 'SELECT' && k !== 'Escape') return true; // (la lista usa las flechas)
    if ((en === 'BUTTON' || en === 'SUMMARY') && (k === 'Enter' || k === ' ')) return true; // (el botón hace lo suyo)
    if (k === 'Escape') {
      if (s.mano) s.soltar(true);
      else s.volver();
    } else if (k === 'ArrowLeft' || k === 'ArrowRight') s.nivel === 2 ? this.otroLibro(k === 'ArrowRight' ? 1 : -1) : s.vecino(k === 'ArrowRight' ? 1 : -1);
    else if (k === 'ArrowUp' || k === 'ArrowDown') {
      if (s.nivel === 1) s.a({ nivel: 2, est: 0 });
      else if (s.nivel === 2) s.vecino(k === 'ArrowDown' ? 1 : -1);
    } else if (k === 'Enter' && s.nivel === 3) this.app.openBookById(s.libro.id);
    else if (k !== 'Enter' && k !== ' ' && k !== 'd') return false;
    e.preventDefault();
    return true;
  }
  otroLibro(d) {
    const s = this.sala, f = s.estantes[s.sec][s.est];
    if (f.length) s.a({ nivel: 3, libro: f[d > 0 ? 0 : f.length - 1] });
  }

  // ---------------------------------------------------------------- los controles
  construir() {
    const r = (this.raiz = document.createElement('section'));
    r.id = 'entrada';
    r.hidden = true;
    r.lang = 'es';
    r.setAttribute('aria-label', 'La biblioteca');
    r.innerHTML = `<canvas role="img" aria-label="La biblioteca en tres dimensiones"></canvas><nav class="en-migas" aria-label="Dónde estás"></nav><div class="en-mano" role="status" hidden></div><div class="en-aviso" role="status" hidden></div><div class="en-pie"></div><section class="en-ficha" aria-label="El libro elegido" hidden></section><form class="en-nombre" hidden></form>`;
    document.body.insertBefore(r, $('bar'));
    this.lienzo = r.querySelector('canvas');
    for (const k of ['migas', 'mano', 'aviso', 'pie', 'ficha', 'nombre']) this[k] = r.querySelector('.en-' + k);
    r.addEventListener('click', (e) => {
      const b = e.target.closest('[data-h]');
      if (b) this.hacer(b.dataset.h, b.dataset.v);
    });
    this.lienzo.addEventListener('pointerdown', () => { this.app.ui.closePopovers(); this.app.ui.closePanel(); if (document.activeElement) document.activeElement.blur(); });
    this.nombre.addEventListener('submit', (e) => { e.preventDefault(); this.crear(); });
    this.nombre.addEventListener('keydown', (e) => { if (e.key === 'Escape') this.nombre.hidden = true; });

    // en la barra de Folio: volver, lámparas, sección nueva y el paso de una vista a otra
    const boton = (h, icono, nombre, donde, antes) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ib e';
      b.lang = 'es';
      b.innerHTML = ICON[icono];
      b.title = nombre;
      b.setAttribute('aria-label', nombre);
      b.addEventListener('click', () => this.hacer(h));
      donde.insertBefore(b, antes);
      return b;
    };
    const [izq, der] = document.querySelectorAll('#bar .cap');
    this.bVolver = boton('volver', 'left', 'Volver', izq, izq.firstChild);
    this.bEstante = boton('estante', 'shelf', 'Ver el estante de Folio', izq, null);
    this.bLuz = boton('luz', 'lamp', 'Encender las lámparas', der, $('add-btn'));
    this.irSala = boton('sala', 'pages', 'Ir a la biblioteca', izq, null);
    this.irSala.className = 'ib s';
    const m = document.createElement('button');
    m.type = 'button';
    m.className = 'e';
    m.setAttribute('role', 'menuitem');
    m.innerHTML = `<span>${ICON.shelf}</span>Sección nueva`;
    m.addEventListener('click', () => { this.app.ui.toggleAddMenu(false); this.pedirNombre(); });
    $('add-menu').append(m);
  }

  hacer(h, v) {
    const s = this.sala, a = this.app;
    switch (h) {
      case 'volver': s.volver(); break;
      case 'estante': this.cambiar(false); break;
      case 'sala': this.cambiar(true); break;
      case 'luz': this.opciones.noche = !s.noche; ponerPref('lamparas', s.noche ? '0' : '1'); s.poner({ noche: !s.noche }); break;
      case 'nivel': s.a({ nivel: +v }); break;
      case 'ambiente': this.opciones.ambiente = v; ponerPref('ambiente', v); s.poner({ ambiente: v }); break;
      case 'est': s.a({ nivel: 2, est: +v }); break;
      case 'orden': s.a({ orden: v }); break;
      case 'paso': s.vecino(+v); break;
      case 'editar': { const q = s.secs[s.sec]; a.ui.openShelfPanel({ shelfId: q.sec || null, label: q.nombre }); break; }
      case 'nueva': this.pedirNombre(); break;
      case 'no': this.nombre.hidden = true; break;
      case 'abrir': a.openBookById(s.libro.id); break;
      case 'detalles': a.ui.openDetails(s.libro.meta); break;
      case 'llevar': this.pistaDicha = true; this.callar(); s.tomar(s.libro, true); break;
      case 'dejar': s.soltar(true); break;
      case 'deshacer': this.callar(); this.deshacer(); break;
      case 'guardar': {
        const vano = s.secs[+$('en-sec').value], est = +$('en-est').value, b = s.libro, f = s.estantes[+$('en-sec').value][est].filter((x) => x !== b);
        this.colocar({ b, vano, est, tras: f.length ? f[f.length - 1].id : null, antes: null, aire: 0 });
        s.orden = 'mio';
        s.refrescar();
        this.decir(`Guardado en ${vano.nombre}, estante ${est + 1}.`, true);
        break;
      }
    }
  }

  pintarControles(e) {
    const { nivel } = e, seccion = e.secs[e.sec], n = this.app.metas.length;
    const b = (h, v, t, on, clase = '') => `<button type="button" class="${clase}" data-h="${h}" data-v="${esc(String(v))}"${on === undefined ? '' : ` aria-pressed="${!!on}"`}>${t}</button>`;
    const ic = (h, v, icono, nombre, no) => `<button type="button" class="ib" data-h="${h}" data-v="${v}" title="${nombre}" aria-label="${nombre}"${no ? ' disabled' : ''}>${ICON[icono]}</button>`;
    this.bVolver.hidden = nivel === 0;
    this.bLuz.dataset.on = e.noche;
    this.bLuz.setAttribute('aria-pressed', e.noche);
    const migas = ['Bibliotheca'];
    if (nivel > 0 && seccion) migas.push(seccion.nombre);
    if (nivel > 1) migas.push(`Estante ${e.est + 1}`);
    this.migas.innerHTML = migas.map((t, i) => b('nivel', i, esc(t))).join('');

    this.mano.hidden = !e.mano;
    if (e.mano) this.mano.innerHTML = `<span>${esc(e.mano.titulo)}. ${nivel ? 'Toca el lugar donde quieras dejarlo.' : 'Elige un librero.'}</span>${b('dejar', '', 'Cancelar')}`;

    let pie = '';
    if (nivel === 0) pie = `<div class="en-tira" role="group" aria-label="Ambiente">${AMBIENTES.map(([k, t]) => b('ambiente', k, t, e.ambiente === k, 'serif')).join('')}</div><span class="en-n">${cuantos(n)}</span>`;
    else if (nivel === 1 && seccion) {
      const alto = seccion.filas.slice(5).some(Boolean);
      pie = ic('paso', -1, 'left', 'Librero anterior', e.sec === 0) + `<div class="en-tira" role="group" aria-label="Estantes">${seccion.filas.slice(0, alto ? 9 : 5).map((q, i) => b('est', i, `<b>Estante ${i + 1}</b><small>${cuantos(q)}</small>`)).join('')}</div>` + ic('editar', '', 'mark', 'Nombre y libros de la sección') + ic('paso', 1, 'right', 'Librero siguiente', e.sec >= e.secs.length - 1);
    } else if (nivel === 2) pie = ic('paso', -1, 'up', 'Estante de arriba') + `<div class="en-tira" role="group" aria-label="Ver en orden">${ORDENES.map(([k, t]) => b('orden', k, t, e.orden === k)).join('')}</div>` + ic('paso', 1, 'down', 'Estante de abajo');
    // se queda donde estaba al deslizarla
    const x = this.pie.querySelector('.en-tira') ? this.pie.querySelector('.en-tira').scrollLeft : 0, igual = this.nivelPie === nivel;
    this.nivelPie = nivel;
    this.pie.hidden = !pie;
    this.pie.innerHTML = pie;
    if (igual && this.pie.querySelector('.en-tira')) this.pie.querySelector('.en-tira').scrollLeft = x;

    const l = nivel === 3 && e.libro;
    this.ficha.hidden = !l;
    if (l) {
      this.ficha.innerHTML = `<h2>${esc(l.titulo)}</h2>${l.autor ? `<p class="en-autor">${esc(l.autor)}</p>` : ''}<p>${esc(seccion.nombre)}, estante ${e.est + 1}, lugar ${e.lugar}<br>${l.paginas} ${l.paginas === 1 ? 'página' : 'páginas'}</p>
        <div class="en-dos">${b('abrir', '', 'Abrir', undefined, 'fuerte')}${b('llevar', '', 'Llevar a otro lugar')}</div>
        <details><summary>Elegir sección y estante de una lista</summary><div class="en-dos"><label>Sección<select id="en-sec">${e.secs.map((q, i) => `<option value="${i}"${i === e.sec ? ' selected' : ''}>${esc(q.nombre)}</option>`).join('')}</select></label><label>Estante<select id="en-est">${[0, 1, 2, 3, 4].map((i) => `<option value="${i}"${i === e.est ? ' selected' : ''}>${i + 1}</option>`).join('')}</select></label></div>${b('guardar', '', 'Guardar aquí', undefined, 'fuerte')}</details>
        <div class="en-fila">${ic('paso', -1, 'left', 'Libro anterior')}${b('volver', '', 'Devolver')}${b('detalles', '', 'Detalles')}${ic('paso', 1, 'right', 'Libro siguiente')}</div>`;
    }
    if (nivel === 2 && !this.pistaDicha && seccion && seccion.n) {
      this.pistaDicha = true;
      this.decir(this.app.isTouch ? 'Mantén pulsado un libro y arrástralo a donde quieras.' : 'Arrastra un libro para ponerlo donde quieras.');
    }
  }

  decir(t, des) {
    clearTimeout(this.reloj);
    this.aviso.innerHTML = `<span>${esc(t)}</span>${des ? '<button type="button" data-h="deshacer">Deshacer</button>' : ''}`;
    this.aviso.hidden = false;
    this.reloj = setTimeout(() => this.callar(), des ? 7000 : 4200);
  }
  callar() {
    clearTimeout(this.reloj);
    this.aviso.hidden = true;
  }

  pedirNombre() {
    this.nombre.innerHTML = '<div role="dialog" aria-label="Sección nueva"><label for="en-seccion">Sección nueva</label><input id="en-seccion" maxlength="40" autocomplete="off" enterkeyhint="done" placeholder="Por ejemplo, Astronomía"><div class="en-dos"><button type="button" data-h="no">Cancelar</button><button type="submit" class="fuerte">Guardar</button></div></div>';
    this.nombre.hidden = false;
    $('en-seccion').focus();
  }
  crear() {
    const v = $('en-seccion').value.trim();
    if (!v) return $('en-seccion').focus();
    this.nombre.hidden = true;
    const s = this.app.createShelf(v); // (y la sala se entera por refrescar)
    this.sala.a({ nivel: 1, sec: this.sala.secs.findIndex((q) => q.sec === s.id) });
    this.decir(`Librero de ${s.name} listo. Trae libros hasta aquí, o añade PDF con el botón +.`);
  }
}
