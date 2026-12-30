/* Lee un Excel en segundo plano (Web Worker) para que la página no se trabe.
   Cada distribuidor arma su lista distinto: acá se detecta qué columna es la
   descripción, el código y el precio. */
var EN_SEGUNDO_PLANO = typeof importScripts === 'function';
if (EN_SEGUNDO_PLANO) importScripts('comun.js?v=4', 'xlsx.full.min.js?v=4');

var DESCRIPCION = [/descrip/, /detalle/, /denominacion/, /producto/, /articulo/, /nombre/, /concepto/, /^item/];
var CODIGO = /^(cod|art|sku|ref|nro|num|item|id\b|n°)/;
var EXTRA = /medida|marca|modelo|color|presentacion|diametro|espesor/;
var PRECIO = /precio|\bprec\b|\bp\.? ?(lista|unit|vta|venta|neto|publico|final|costo)|costo|neto|importe|\bpvp\b|valor|unitario|contado|\blista\b|\$|\busd\b|dolar|mayorista|minorista|gremio|c\/ ?iva|s\/ ?iva|(con|sin|mas|\+) ?iva/;
var DOLAR = /u\$s|us\$|u\$d|\busd\b|dolar/i;

function texto(celda) {
  if (!celda || celda.v == null || celda.t === 'e' || celda.t === 'z') return '';
  return String(celda.v).replace(/\s+/g, ' ').trim();
}
function esNumero(celda) { return !!celda && celda.t === 'n'; }

// "$ 1.234,56", "1,234.56", "1.234" o un número de Excel -> número (o null)
function aPrecio(celda) {
  if (!celda) return null;
  if (celda.t === 'n') return celda.v > 0 ? celda.v : null;
  if (celda.t !== 's') return null;
  var s = String(celda.v).replace(/u\$s|us\$|u\$d|usd|ars|\$|\s/gi, '').replace(/[.,]-+$/, '');
  if (!/^\d[\d.,]*$/.test(s)) return null;
  var coma = s.lastIndexOf(','), punto = s.lastIndexOf('.');
  if (coma >= 0 && punto >= 0) {
    s = coma > punto ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (/^[1-9]\d{0,2}([.,]\d{3})+$/.test(s)) {
    s = s.replace(/[.,]/g, '');
  } else {
    s = s.replace(',', '.');
  }
  var n = Number(s);
  return n > 0 ? n : null;
}

function esPrecio(t) {
  if (!t || t.length > 40 || !PRECIO.test(t)) return false;
  if (/codigo|\bcod\b|cantidad|\bcant|fecha|moneda|variacion|vigencia|descrip/.test(t)) return false;
  return /precio/.test(t) || !/%|dto|descuento|bonif|stock|peso|\bkg/.test(t);
}

// Cuanto más alto, más probable que sea el precio que cobra el distribuidor
function puntaje(t) {
  var p = 5;
  if (/precio/.test(t)) p += 3;
  if (/lista|costo|neto|unit/.test(t)) p += 1;
  if (/venta|vta/.test(t)) p -= 1;
  if (/sugerido|publico|pvp|anterior|viejo/.test(t)) p -= 4;
  if (/bulto|caja|pack|docena/.test(t)) p -= 2;
  return p;
}

function filaTitulos(fila) {
  var t = [], numeros = 0;
  for (var c = 0; c < (fila || []).length; c++) {
    if (esNumero(fila[c])) numeros++;
    t[c] = fila[c] && fila[c].t === 's' ? normalizar(texto(fila[c])) : '';
  }
  return numeros > 1 ? null : t;
}

function armarBloque(t, desde, hasta) {
  var b = { desde: desde, hasta: hasta, desc: -1, cod: -1, mon: -1, extra: [], precios: [] }, c, i;
  for (c = desde; c < hasta; c++) if (esPrecio(t[c])) b.precios.push({ c: c, nombre: t[c] });
  function libre(c) { return t[c] && t[c].length <= 40 && !esPrecio(t[c]); }
  for (i = 0; i < DESCRIPCION.length && b.desc < 0; i++)
    for (c = desde; c < hasta; c++) if (libre(c) && !/^cod/.test(t[c]) && DESCRIPCION[i].test(t[c])) { b.desc = c; break; }
  for (c = desde; c < hasta; c++) {
    if (!libre(c) || c === b.desc) continue;
    if (/moneda|^mon\b/.test(t[c])) b.mon = c;
    else if (b.cod < 0 && CODIGO.test(t[c])) b.cod = c;
    else if (EXTRA.test(t[c])) b.extra.push(c);
  }
  return b.precios.length && (b.desc >= 0 || b.cod >= 0) ? b : null;
}

// Devuelve los bloques de columnas (hay listas con dos tablas una al lado de la otra)
function detectar(t) {
  if (!t) return null;
  var primero = -1, inicios = [], bloques = [], i;
  for (i = 0; i < t.length; i++) if (t[i]) { if (primero < 0) primero = i; if (t[i] === t[primero]) inicios.push(i); }
  if (primero < 0) return null;
  if (inicios.length > 1) {
    for (i = 0; i < inicios.length; i++) {
      var b = armarBloque(t, inicios[i], i + 1 < inicios.length ? inicios[i + 1] : t.length);
      if (!b) { bloques = []; break; }
      bloques.push(b);
    }
    if (bloques.length) return bloques;
  }
  var unico = armarBloque(t, 0, t.length);
  return unico ? [unico] : null;
}

function unir(a, b) {
  var r = [];
  for (var i = 0; i < Math.max(a.length, b.length); i++) r[i] = ((a[i] || '') + ' ' + (b[i] || '')).trim();
  return r;
}

// Mira los datos para saber cuál columna tiene los nombres
function columnaDescripcion(filas, desde, col0, col1, excluir) {
  var suma = {}, mejor = -1;
  for (var r = desde; r < Math.min(filas.length, desde + 300); r++) {
    var f = filas[r] || [];
    for (var c = col0; c < Math.min(col1, f.length); c++) {
      if (excluir.indexOf(c) >= 0 || !f[c] || f[c].t !== 's' || !/[a-z]{2}/i.test(f[c].v)) continue;
      suma[c] = (suma[c] || 0) + Math.min(texto(f[c]).length, 60);
      if (mejor < 0 || suma[c] > suma[mejor]) mejor = c;
    }
  }
  return mejor;
}

// Hoja sin títulos: se deduce todo por el contenido
function deducir(filas) {
  var ancho = 0, r, c;
  for (r = 0; r < filas.length; r++) ancho = Math.max(ancho, (filas[r] || []).length);
  var desc = columnaDescripcion(filas, 0, 0, ancho, []);
  if (desc < 0) return null;
  var total = 0, cuenta = [], decimales = [];
  for (r = 0; r < Math.min(filas.length, 500); r++) {
    var f = filas[r] || [];
    if (!texto(f[desc])) continue;
    var alguno = false;
    for (c = 0; c < ancho; c++) {
      var p = c === desc ? null : aPrecio(f[c]);
      if (p == null) continue;
      alguno = true;
      cuenta[c] = (cuenta[c] || 0) + 1;
      if (p % 1) decimales[c] = (decimales[c] || 0) + 1;
    }
    if (alguno) total++;
  }
  var precios = [];
  for (c = 0; c < ancho; c++) if (cuenta[c] && cuenta[c] >= total * 0.5)
    precios.push({ c: c, nombre: 'columna ' + XLSX.utils.encode_col(c), p: (c > desc ? 4 : 0) + (decimales[c] ? 2 : 0) });
  if (!precios.length) return null;
  var derecha = precios.filter(function (x) { return x.c > desc; });
  if (derecha.length) precios = derecha;
  return [{ desde: 0, hasta: ancho, desc: desc, cod: desc > 0 ? 0 : -1, mon: -1, extra: [], precios: precios }];
}

function leerHoja(filas, salida) {
  var bloques = null, hayTitulos = false, seccion = '', hojaDolar = false, r, i;

  for (r = 0; r < Math.min(filas.length, 15); r++)
    for (i = 0; i < (filas[r] || []).length; i++)
      if (/(precios?|lista|valores).{0,25}(dolar|usd|u\$s)/.test(normalizar(texto(filas[r][i])))) hojaDolar = true;

  function usar(bs, fila) {
    bloques = bs;
    bs.forEach(function (b) {
      if (b.desc < 0) b.desc = columnaDescripcion(filas, fila + 1, b.desde, b.hasta, b.precios.map(function (p) { return p.c; }).concat(b.cod));
      var clave = b.precios.map(function (p) { return p.nombre; }).join('|');
      if (salida.claves[clave] == null) {
        salida.claves[clave] = salida.grupos.length;
        salida.grupos.push({
          cols: b.precios.map(function (p) { return p.nombre; }),
          puntos: b.precios.map(function (p) { return p.p != null ? p.p : puntaje(p.nombre); }),
          cuenta: b.precios.map(function () { return 0; }),
          sel: 0
        });
      }
      b.g = salida.claves[clave];
    });
  }

  function datos(fila) {
    var llenas = 0, unica = '';
    for (var c = 0; c < fila.length; c++) { var x = texto(fila[c]); if (x) { llenas++; unica = x; } }
    if (!llenas) return;
    if (llenas === 1) { if (/[a-z]{3}/i.test(unica)) seccion = unica.length <= 60 ? unica : ''; return; }
    bloques.forEach(function (b) {
      var desc = b.desc >= 0 ? texto(fila[b.desc]) : '';
      var cod = b.cod >= 0 ? texto(fila[b.cod]) : '';
      if (!desc && !cod) return;
      var dolar = 0, hay = false, grupo = salida.grupos[b.g];
      var monedaDolar = b.mon >= 0 && /u\$s|us\$|usd|dol/i.test(texto(fila[b.mon]));
      var precios = b.precios.map(function (p, k) {
        var celda = fila[p.c], n = aPrecio(celda);
        if (n == null) return null;
        hay = true; grupo.cuenta[k]++;
        if (hojaDolar || monedaDolar || DOLAR.test(p.nombre) || DOLAR.test(celda.z || '') || (celda.t === 's' && DOLAR.test(celda.v))) dolar |= 1 << k;
        return n;
      });
      if (!hay && !(cod && desc)) return;
      b.extra.forEach(function (c) {
        var e = texto(fila[c]);
        if (e && normalizar(desc).indexOf(normalizar(e)) < 0) desc += ' ' + e;
      });
      if (!desc.trim()) desc = cod;
      salida.items.push({ d: desc.trim(), c: cod, s: seccion, g: b.g, p: precios, u: dolar, n: normalizar(desc + ' ' + cod + ' ' + seccion) });
    });
  }

  for (r = 0; r < filas.length; r++) {
    var fila = filas[r] || [];
    var t = filaTitulos(fila), sig = filaTitulos(filas[r + 1]), bs = detectar(t);
    if (bs) {
      // Títulos en dos renglones: "PRECIO" y abajo "s/IVA | c/IVA"
      var llenos = (sig || []).filter(Boolean);
      if (llenos.length && llenos.every(esPrecio)) {
        // un título combinado sobre varias columnas se repite en las que siguen
        var arriba = t.slice();
        for (i = 1; i < sig.length; i++) if (sig[i] && !arriba[i] && esPrecio(arriba[i - 1])) arriba[i] = arriba[i - 1];
        bs = detectar(unir(arriba, sig)) || bs; r++;
      }
    } else if (t && sig && t.filter(Boolean).length > 1 && !detectar(sig)) {
      bs = detectar(unir(t, sig));
      if (bs) r++;
    }
    if (bs) { usar(bs, r); hayTitulos = true; seccion = ''; continue; }
    if (bloques) datos(fila);
  }

  if (!hayTitulos) {
    var d = deducir(filas);
    if (d) { usar(d, -1); filas.forEach(function (f) { datos(f || []); }); }
  }
}

function abrir(buffer, nombre) {
  var op = { dense: true, cellFormula: false, cellHTML: false, cellText: false, cellNF: true, raw: true };
  if (/\.csv$/i.test(nombre)) {
    var s;
    try { s = new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
    catch (e) { s = new TextDecoder('windows-1252').decode(buffer); }
    op.type = 'string';
    return XLSX.read(s, op);
  }
  op.type = 'array';
  return XLSX.read(new Uint8Array(buffer), op);
}

function leerExcel(buffer, nombre) {
  try {
    var libro = abrir(buffer, nombre);
    var salida = { grupos: [], claves: {}, items: [] };
    libro.SheetNames.forEach(function (n, i) {
      var info = libro.Workbook && libro.Workbook.Sheets && libro.Workbook.Sheets[i];
      if (info && info.Hidden) return;
      var filas = libro.Sheets[n] && libro.Sheets[n]['!data'];
      if (filas) leerHoja(filas, salida);
    });
    salida.grupos.forEach(function (g) {
      var max = Math.max.apply(null, g.cuenta), mejor = -Infinity;
      g.cols.forEach(function (_, k) {
        var p = g.puntos[k] - (g.cuenta[k] < max * 0.3 ? 20 : 0);
        if (p > mejor) { mejor = p; g.sel = k; }
      });
    });
    var conPrecio = salida.items.some(function (it) { return it.p.some(function (p) { return p != null; }); });
    if (!conPrecio) return { error: 'no tiene productos con precio adentro.' };
    return { grupos: salida.grupos, items: salida.items };
  } catch (err) {
    return { error: /password|encrypt/i.test(err && err.message) ? 'tiene contraseña. Abrilo en Excel, guardalo sin contraseña y volvé a cargarlo.' : 'no se pudo leer. Probá abrirlo en Excel y guardarlo de nuevo.' };
  }
}

if (EN_SEGUNDO_PLANO) onmessage = function (e) { postMessage(leerExcel(e.data.buffer, e.data.nombre)); };
