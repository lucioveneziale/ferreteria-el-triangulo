/* Buscador de precios. Las listas se guardan en este navegador (IndexedDB). */
(function () {
  'use strict';

  var AUMENTO = 90;      // porcentaje que se suma al precio de lista
  var POR_PAGINA = 40;   // resultados que se dibujan por vez

  var $ = function (id) { return document.getElementById(id); };
  var listas = [], encontrados = [], mostrados = 0, db = null, cargando = false, espera;

  /* ---------- Guardado ---------- */
  function abrirBase() {
    return new Promise(function (ok, mal) {
      var p = indexedDB.open('ferreteria-el-triangulo', 1);
      p.onupgradeneeded = function () { p.result.createObjectStore('listas', { keyPath: 'id' }); };
      p.onsuccess = function () { ok(p.result); };
      p.onerror = function () { mal(p.error); };
    });
  }
  function operar(modo, accion) {
    return new Promise(function (ok, mal) {
      if (!db) return mal(new Error('sin base'));
      var t = db.transaction('listas', modo), pedido = accion(t.objectStore('listas'));
      t.oncomplete = function () { ok(pedido.result); };
      t.onerror = t.onabort = function () { mal(t.error); };
    });
  }
  function guardar(l) {
    return operar('readwrite', function (s) { return s.put(l); }).catch(function () {
      aviso('No se pudo guardar «' + l.nombre + '» en este equipo. Vas a poder usarla ahora, pero no va a quedar al cerrar la página.', 'error');
    });
  }

  /* ---------- Utilidades ---------- */
  function nodo(tag, clase, texto) {
    var n = document.createElement(tag);
    if (clase) n.className = clase;
    if (texto != null) n.textContent = texto;
    return n;
  }
  function boton(texto, clase, alTocar) {
    var b = nodo('button', 'boton ' + clase, texto);
    b.type = 'button'; b.onclick = alTocar;
    return b;
  }
  var formato = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function plata(n, dolar) { return (dolar ? 'US$ ' : '$ ') + formato.format(n); }
  function miles(n) { return n.toLocaleString('es-AR'); }
  function conAumento(p) { return Math.round(p * (100 + AUMENTO)) / 100; }
  function aviso(texto, clase) {
    var n = nodo('div', 'aviso ' + (clase || ''), texto);
    $('avisos').appendChild(n);
    return n;
  }

  /* ---------- Búsqueda ---------- */
  var VACIAS = /^(de|del|la|el|los|las|para|con|por|un|una|y)$/;

  function palabras(q) {
    var todas = [];
    normalizar(q).split(' ').forEach(function (t) {
      var m = /^(\d[\d.\/]*)([a-z]+)$/.exec(t);       // "20mm" encuentra también "20 mm"
      if (m) todas.push(m[1], m[2]); else if (t) todas.push(t);
    });
    var utiles = todas.filter(function (t) { return !VACIAS.test(t); });
    return (utiles.length ? utiles : todas).map(function (t) {   // plurales
      return /^[a-z]{5,}$/.test(t) ? t.replace(/e?s$/, '') : t;
    });
  }
  function esDigito(c) { return c >= '0' && c <= '9'; }

  // Las medidas se comparan enteras: "20" no trae "200" y "1/2" no trae "11/2"
  function tieneMedida(n, t) {
    var i = -1;
    while ((i = n.indexOf(t, i + 1)) >= 0) {
      var a = n.charAt(i - 1), f = i + t.length, d = n.charAt(f);
      if (esDigito(a) || ((a === '/' || a === '.') && esDigito(n.charAt(i - 2)))) continue;
      if (esDigito(t.charAt(t.length - 1)) && (esDigito(d) || ((d === '/' || d === '.') && esDigito(n.charAt(f + 1))))) continue;
      return true;
    }
    return false;
  }

  function filtrar(ps, exacto) {
    var r = [], solo = $('filtro').value;
    listas.forEach(function (l) {
      if (!l.activa || (solo && l.id !== solo)) return;
      for (var i = 0; i < l.items.length; i++) {
        var it = l.items[i], ok = true;
        for (var k = 0; k < ps.length && ok; k++)
          ok = exacto && esDigito(ps[k].charAt(0)) ? tieneMedida(it.n, ps[k]) : it.n.indexOf(ps[k]) >= 0;
        if (!ok) continue;
        var sel = l.grupos[it.g].sel;
        r.push({ it: it, l: l, precio: it.p[sel], dolar: !!(it.u & (1 << sel)) });
      }
    });
    return r;
  }

  function buscar() {
    var q = $('q').value, ps = palabras(q);
    $('limpiar').hidden = !q;
    $('sugerencias').hidden = !!ps.length || !$('palabras').firstChild;
    $('resultados').textContent = '';
    $('mas').hidden = true;
    encontrados = []; mostrados = 0;
    if (!ps.length) {
      var total = enUso().reduce(function (s, l) { return s + l.items.length; }, 0);
      $('resumen').textContent = total ? miles(total) + ' productos listos para buscar.'
        : 'No hay ninguna lista en uso. Entrá a «Mis Excel» y tocá «Volver a usar» en alguna.';
      return;
    }
    encontrados = filtrar(ps, true);
    if (!encontrados.length) encontrados = filtrar(ps, false);
    // Más barato primero; los precios en dólares y los que no tienen precio, al final
    function orden(x) { return x.precio == null ? 2 : x.dolar ? 1 : 0; }
    encontrados.sort(function (a, b) { return orden(a) - orden(b) || a.precio - b.precio; });
    var n = encontrados.length;
    $('resumen').textContent = n
      ? miles(n) + (n === 1 ? ' resultado.' : ' resultados, del más barato al más caro.')
      : 'No encontré «' + q.trim() + '». Probá con menos palabras o revisá cómo está escrito.';
    mostrar();
  }

  function parte(titulo, valor, clase) {
    var d = nodo('div', clase);
    d.appendChild(nodo('small', '', titulo));
    d.appendChild(document.createTextNode(valor));
    return d;
  }

  function mostrar() {
    var caja = document.createDocumentFragment();
    encontrados.slice(mostrados, mostrados + POR_PAGINA).forEach(function (x) {
      var li = nodo('li'), info = nodo('div', 'info'), origen = nodo('div', 'origen');
      info.appendChild(nodo('div', 'producto', x.it.d));
      origen.appendChild(nodo('b', '', '(Lista: ' + x.l.nombre + ')'));
      var detalle = [];
      if (x.it.c && x.it.c !== x.it.d) detalle.push('Cód. ' + x.it.c);
      if (x.it.s) detalle.push(x.it.s);
      if (detalle.length) origen.appendChild(document.createTextNode(' ' + detalle.join(' · ')));
      info.appendChild(origen);
      li.appendChild(info);

      var c = nodo('div', 'cuenta');
      if (x.precio == null) c.textContent = 'Sin precio en la lista';
      else {
        c.appendChild(parte('Precio de lista', plata(x.precio, x.dolar)));
        c.appendChild(nodo('span', 'signo', '+ ' + AUMENTO + '% ='));
        c.appendChild(parte('Precio final', plata(conAumento(x.precio), x.dolar), 'final'));
      }
      li.appendChild(c);
      caja.appendChild(li);
    });
    $('resultados').appendChild(caja);
    mostrados = Math.min(mostrados + POR_PAGINA, encontrados.length);
    $('mas').hidden = mostrados >= encontrados.length;
  }

  /* ---------- Mes y distribuidor, según el nombre del archivo ---------- */
  var MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  var RE_MES = /\b(ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic)(?:ro|rero|zo|il|o|io|sto|tiembre|iembre|ubre)?\b/;
  var CORTOS = { ene: 0, feb: 1, mar: 2, abr: 3, may: 4, jun: 5, jul: 6, ago: 7, sep: 8, set: 8, oct: 9, nov: 10, dic: 11 };

  function limpio(archivo) {
    return normalizar(archivo.replace(/\.[^.]+$/, '')).replace(/[^a-z0-9]+/g, ' ').replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2').trim();
  }
  // Devuelve año*12+mes, o null si el nombre no lo dice
  function periodoDe(archivo) {
    var t = limpio(archivo), hoy = new Date(), m, mes = null, anio = null;
    if ((m = RE_MES.exec(t))) {
      mes = CORTOS[m[1]];
      var a = /\b(20\d\d)\b/.exec(t) || /^ (2\d)\b/.exec(t.slice(m.index + m[0].length));
      if (a) anio = Number(a[1]);
    } else if ((m = /\b(20\d\d) (0?[1-9]|1[0-2])\b/.exec(t))) { anio = +m[1]; mes = m[2] - 1; }
    else if ((m = /\b(?:\d{1,2} )?(0?[1-9]|1[0-2]) (20\d\d|2\d)\b/.exec(t))) { mes = m[1] - 1; anio = +m[2]; }
    if (mes == null) return null;
    if (anio == null) {   // sin año: el más cercano a hoy
      var ahora = hoy.getFullYear() * 12 + hoy.getMonth(), dif = mes - hoy.getMonth();
      return ahora + (dif > 6 ? dif - 12 : dif < -6 ? dif + 12 : dif);
    }
    return (anio < 100 ? 2000 + anio : anio) * 12 + mes;
  }
  function nombrePeriodo(p) {
    var m = MESES[p % 12];
    return m.charAt(0).toUpperCase() + m.slice(1) + ' ' + Math.floor(p / 12);
  }
  // "Sanitarios Sur noviembre 2026.xlsx" y "sanitarios_sur_12-26.xlsx" -> "sanitarios sur"
  function claveDe(archivo) {
    return limpio(archivo).split(' ').filter(function (p) {
      return !/^\d+$/.test(p) && !RE_MES.test(p) && !/^(listas?|precios?|de|del|la|el|al|y|mes|nueva?|actualizad[ao]|vigente|final|copia|excel|mayoristas?|vigencia)$/.test(p);
    }).join(' ');
  }
  function momento(l) { return l.periodo != null ? l.periodo : new Date(l.fecha).getFullYear() * 12 + new Date(l.fecha).getMonth(); }
  function huella(items) {
    return items.length + ':' + items.reduce(function (s, it) { return s + (it.p[0] || 0) + it.n.length; }, 0);
  }

  /* ---------- Carga de Excel ---------- */
  function script(src) {
    return new Promise(function (ok, mal) {
      var s = document.createElement('script');
      s.src = src; s.onload = ok; s.onerror = mal;
      document.head.appendChild(s);
    });
  }
  // Si la página se abre con doble clic desde una carpeta no hay segundo plano: se lee acá mismo
  function leerDirecto(buffer, nombre) {
    var listo = window.leerExcel ? Promise.resolve() : script('xlsx.full.min.js?v=4').then(function () { return script('lector.js?v=4'); });
    return listo.then(function () { return window.leerExcel(buffer, nombre); });
  }
  function leer(archivo) {
    return new Promise(function (ok) {
      var fr = new FileReader();
      function fallo() { ok({ error: 'no se pudo leer. Revisá la conexión a internet y probá de nuevo.' }); }
      fr.onerror = function () { ok({ error: 'no se pudo abrir. Si está abierto en Excel, cerralo y probá de nuevo.' }); };
      fr.onload = function () {
        if (location.protocol === 'file:') { leerDirecto(fr.result, archivo.name).then(ok, fallo); return; }
        var w = new Worker('lector.js?v=4');
        w.onmessage = function (e) { w.terminate(); ok(e.data); };
        w.onerror = function () { w.terminate(); fallo(); };
        w.postMessage({ buffer: fr.result, nombre: archivo.name }, [fr.result]);
      };
      fr.readAsArrayBuffer(archivo);
    });
  }

  // Suma la lista a la carpeta. Si ya había una del mismo distribuidor, la más vieja queda guardada sin usarse.
  function incorporar(l) {
    var mismas = listas.filter(function (o) {
      return o.archivo.toLowerCase() === l.archivo.toLowerCase() || (l.clave && o.clave === l.clave && momento(o) !== momento(l));
    });
    var igual = mismas.filter(function (o) { return o.archivo.toLowerCase() === l.archivo.toLowerCase() && huella(o.items) === huella(l.items); })[0];
    var anterior = igual || mismas.slice().sort(function (a, b) { return momento(b) - momento(a) || b.fecha - a.fecha; })[0];
    if (anterior) {   // respeta la columna de precio que ya se había elegido
      var elegidas = anterior.grupos.map(function (g) { return g.cols[g.sel]; });
      l.grupos.forEach(function (g) {
        g.cols.forEach(function (c, k) { if (g.cuenta[k] && elegidas.indexOf(c) >= 0) g.sel = k; });
      });
    }
    if (igual) {
      l.id = igual.id; l.nombre = igual.nombre; l.activa = igual.activa;
      listas[listas.indexOf(igual)] = l;
      return guardar(l);
    }
    var tareas = [];
    mismas.forEach(function (o) {
      if (!o.activa) return;
      if (momento(o) > momento(l)) {
        l.activa = false;
        aviso('«' + l.nombre + '» es más vieja que «' + o.nombre + '», así que quedó guardada. Si la querés usar igual, tocá «Volver a usar».');
      } else {
        o.activa = false; tareas.push(guardar(o));
        aviso('Ahora se usa «' + l.nombre + '». La anterior' + (o.nombre !== l.nombre ? ', «' + o.nombre + '»,' : '') + ' quedó guardada por si la necesitás.');
      }
    });
    listas.push(l);
    tareas.push(guardar(l));
    return Promise.all(tareas);
  }

  function cargar(archivos) {
    archivos = Array.prototype.slice.call(archivos).filter(function (a) { return a.name.indexOf('~$') !== 0; });
    if (!archivos.length || cargando) return Promise.resolve();
    cargando = true;
    ver('listas');
    $('avisos').textContent = '';
    window.scrollTo(0, 0);
    var progreso = aviso(''), bien = 0, revisar = 0;

    return archivos.reduce(function (antes, a, i) {
      return antes.then(function () {
        progreso.textContent = 'Leyendo ' + (i + 1) + ' de ' + archivos.length + ': ' + a.name + '…';
        if (!/\.(xlsx|xls|xlsm|xlsb|csv|ods)$/i.test(a.name)) {
          aviso('«' + a.name + '» no es un Excel, así que no se cargó.', 'error');
          return;
        }
        return leer(a).then(function (r) {
          if (r.error) { aviso('«' + a.name + '» ' + r.error, 'error'); return; }
          var l = {
            id: Date.now() + '-' + i + '-' + Math.random().toString(36).slice(2, 8),
            nombre: a.name.replace(/\.[^.]+$/, '').replace(/_/g, ' '),
            archivo: a.name, fecha: Date.now(), activa: true,
            periodo: periodoDe(a.name), clave: claveDe(a.name),
            grupos: r.grupos, items: r.items
          };
          bien++;
          if (l.grupos.some(function (g) { return opciones(g).length > 1; })) revisar++;
          return incorporar(l);
        });
      });
    }, Promise.resolve()).then(function () {
      progreso.parentNode.removeChild(progreso);
      if (bien) {
        var n = aviso((bien === 1 ? 'Listo, se cargó 1 archivo.' : 'Listo, se cargaron ' + bien + ' archivos.') +
          (revisar ? ' Hay listas con más de un precio: abajo podés elegir cuál usar.' : ''), 'bien');
        n.appendChild(boton('Buscar un producto', '', function () { ver('buscar'); }));
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
      }
      cargando = false;
      dibujarListas();
    });
  }

  /* ---------- Carpeta ---------- */
  function opciones(g) {
    return g.cols.map(function (c, k) { return k; }).filter(function (k) { return g.cuenta[k] > 0; });
  }
  function ejemplo(l, gi) {
    var sel = l.grupos[gi].sel;
    for (var i = 0; i < l.items.length; i++) {
      var it = l.items[i];
      if (it.g === gi && it.p[sel] != null) return 'Ejemplo: ' + it.d + ' → ' + plata(it.p[sel], it.u & (1 << sel));
    }
    return '';
  }

  function dibujarPrecio(l, g, gi) {
    var ops = opciones(g);
    if (!ops.length) return null;
    var d = nodo('div', 'columna'), ej = nodo('div', 'origen', ejemplo(l, gi));
    if (ops.length > 1) {
      var et = nodo('label', '', 'Esta lista tiene varios precios. ¿Cuál usamos?'), s = nodo('select');
      s.id = 'col-' + l.id + '-' + gi; et.htmlFor = s.id;
      ops.forEach(function (k) {
        var o = nodo('option', '', g.cols[k].toUpperCase());
        o.value = k; o.selected = k === g.sel;
        s.appendChild(o);
      });
      s.onchange = function () { g.sel = Number(s.value); ej.textContent = ejemplo(l, gi); guardar(l); };
      d.appendChild(et); d.appendChild(s);
    } 
    d.appendChild(ej);
    return d;
  }

  function dibujarArchivo(l) {
    var li = nodo('li', 'archivo'), fila = nodo('div', 'fila'), datos = nodo('div', 'info');
    fila.appendChild(nodo('span', 'hoja', 'XLS'));
    fila.firstChild.setAttribute('aria-hidden', 'true');
    datos.appendChild(nodo('h4', '', l.nombre));
    datos.appendChild(nodo('p', 'origen', nombrePeriodo(momento(l)) + ' · ' + miles(l.items.length) + (l.items.length === 1 ? ' producto' : ' productos')));
    fila.appendChild(datos);
    li.appendChild(fila);

    // El precio se muestra siempre; si el Excel trae muchas tablas distintas, el resto va plegado
    var precios = l.grupos.map(function (g, gi) { return dibujarPrecio(l, g, gi); }).filter(Boolean);
    precios.slice(0, 2).forEach(function (d) { li.appendChild(d); });
    if (precios.length > 2) {
      var det = nodo('details');
      det.appendChild(nodo('summary', '', 'Ver los otros precios de este Excel (' + (precios.length - 2) + ')'));
      precios.slice(2).forEach(function (d) { det.appendChild(d); });
      li.appendChild(det);
    }

    var ac = nodo('div', 'acciones');
    var usar = boton(l.activa ? 'Dejar de usar' : 'Volver a usar', (l.activa ? 'claro' : '') + ' chico', function () {
      l.activa = !l.activa;
      guardar(l); dibujarListas();
      var nuevo = document.querySelector('[data-usar="' + l.id + '"]');   // el foco sigue a la lista
      if (nuevo) nuevo.focus();
    });
    usar.setAttribute('data-usar', l.id);
    ac.appendChild(usar);
    ac.appendChild(boton('Cambiar nombre', 'claro chico', function () {
      var n = prompt('Nombre de la lista:', l.nombre);
      if (n && n.trim()) { l.nombre = n.trim(); guardar(l); dibujarListas(); }
    }));
    ac.appendChild(boton('Eliminar', 'borrar chico', function () {
      if (cargando || !confirm('¿Eliminar «' + l.nombre + '» de la página? Tu archivo de Excel original no se toca.')) return;
      operar('readwrite', function (s) { return s.delete(l.id); }).catch(function () {});
      listas.splice(listas.indexOf(l), 1);
      $('avisos').textContent = '';
      dibujarListas();
    }));
    Array.prototype.forEach.call(ac.children, function (b) { b.setAttribute('aria-label', b.textContent + ': ' + l.nombre); });
    li.appendChild(ac);
    return li;
  }

  function enUso() { return listas.filter(function (l) { return l.activa; }); }

  function dibujarListas() {
    var hay = listas.length > 0, caja = $('listas');
    $('cant-listas').textContent = hay ? String(listas.length) : '';
    $('vista-listas').className = hay ? '' : 'primera-vez';
    $('titulo-listas').textContent = hay ? 'Mis Excel' : 'Empecemos: cargá tus listas de precios';
    $('titulo-zona').textContent = hay ? 'Agregar más Excel' : 'Arrastrá tus Excel hasta acá';
    caja.textContent = '';
    var orden = listas.slice().sort(function (a, b) {
      return momento(b) - momento(a) || a.nombre.localeCompare(b.nombre) || b.fecha - a.fecha;
    });
    [['Se usan al buscar', '', true],
     ['Guardadas', 'No aparecen al buscar. Quedan acá por si las necesitás.', false]].forEach(function (s) {
      var estas = orden.filter(function (l) { return !!l.activa === s[2]; });
      if (!estas.length) return;
      caja.appendChild(nodo('h3', '', s[0] + ' (' + estas.length + ')'));
      if (s[1]) caja.appendChild(nodo('p', 'origen', s[1]));
      var ul = nodo('ul', s[2] ? '' : 'guardadas');
      estas.forEach(function (l) { ul.appendChild(dibujarArchivo(l)); });
      caja.appendChild(ul);
    });
  }

  // Palabras más comunes de las listas, para probar con un toque
  function dibujarSugerencias() {
    var cuenta = {}, caja = $('palabras');
    enUso().forEach(function (l) {
      l.items.forEach(function (it) {
        var m = /^[a-zñáéíóúü]{4,}(?=\s|$)/i.exec(it.d);
        if (m) { var p = m[0].toLowerCase(); cuenta[p] = (cuenta[p] || 0) + 1; }
      });
    });
    caja.textContent = '';
    Object.keys(cuenta).sort(function (a, b) { return cuenta[b] - cuenta[a]; }).slice(0, 8).forEach(function (p) {
      caja.appendChild(boton(p, 'claro', function () { $('q').value = p; buscar(); $('q').focus(); }));
    });
  }

  // Filtro "Buscar en" de la pantalla de búsqueda
  function dibujarFiltro() {
    var f = $('filtro'), antes = f.value, usadas = enUso();
    f.textContent = '';
    [{ id: '', nombre: 'Todas las listas' }].concat(usadas).forEach(function (l) {
      var o = nodo('option', '', l.nombre); o.value = l.id; f.appendChild(o);
    });
    f.value = usadas.some(function (l) { return l.id === antes; }) ? antes : '';
    $('caja-filtro').hidden = usadas.length < 2;
  }

  /* ---------- Navegación y eventos ---------- */
  function ver(cual) {
    if (cual === 'buscar' && !listas.length) {
      cual = 'listas';
      $('avisos').textContent = '';
      aviso('Para buscar, primero cargá al menos un Excel.');
    }
    ['buscar', 'listas'].forEach(function (v) {
      $('vista-' + v).hidden = v !== cual;
      if (v === cual) $('ir-' + v).setAttribute('aria-current', 'page');
      else $('ir-' + v).removeAttribute('aria-current');
    });
    if (cual === 'buscar') { dibujarFiltro(); dibujarSugerencias(); buscar(); $('q').focus(); }
    else dibujarListas();
  }

  $('ir-buscar').onclick = function () { ver('buscar'); };
  $('ir-listas').onclick = function () { ver('listas'); };
  $('mas').onclick = mostrar;
  $('filtro').onchange = buscar;
  $('limpiar').onclick = function () { $('q').value = ''; buscar(); $('q').focus(); };
  $('q').oninput = function () { clearTimeout(espera); espera = setTimeout(buscar, 180); };
  $('q').onkeydown = function (e) {
    if (e.key === 'Enter') { clearTimeout(espera); buscar(); }
    if (e.key === 'Escape') $('limpiar').onclick();
  };
  $('elegir').onclick = function () { $('archivos').click(); };
  $('archivos').onchange = function () {
    var copia = Array.prototype.slice.call(this.files);
    this.value = '';
    cargar(copia);
  };

  // Se puede soltar en cualquier parte de la página
  function traeArchivos(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') >= 0; }
  document.addEventListener('dragover', function (e) { if (traeArchivos(e)) { e.preventDefault(); $('soltar').hidden = false; } });
  document.addEventListener('dragleave', function (e) { if (!e.relatedTarget) $('soltar').hidden = true; });
  document.addEventListener('drop', function (e) {
    if (!traeArchivos(e)) return;
    e.preventDefault(); $('soltar').hidden = true;
    cargar(e.dataTransfer.files);
  });

  abrirBase().then(function (b) {
    db = b;
    return operar('readonly', function (s) { return s.getAll(); });
  }).then(function (r) {
    listas = r;
    listas.forEach(function (l) {   // listas guardadas con la primera versión
      if (l.activa === undefined) { l.activa = true; l.periodo = periodoDe(l.archivo); l.clave = claveDe(l.archivo); }
    });
  })
    .catch(function () { aviso('Este navegador no deja guardar datos (¿ventana de incógnito?). Las listas se van a perder al cerrar.', 'error'); })
    .then(function () { dibujarListas(); ver(listas.length ? 'buscar' : 'listas'); });
})();
