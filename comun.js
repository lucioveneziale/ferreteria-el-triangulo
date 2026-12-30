/* Funciones que usan tanto la página (app.js) como el lector de Excel (lector.js). */

// Pasa a minúsculas, saca acentos y unifica medidas: "CAÑO 1½" -> "cano 1 1/2"
function normalizar(t) {
  return String(t)
    .replace(/½/g, ' 1/2 ').replace(/¼/g, ' 1/4 ').replace(/¾/g, ' 3/4 ')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/["'”“″′´`]/g, ' ')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\s+/g, ' ')
    .trim();
}
