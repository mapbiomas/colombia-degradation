/****
 * Nombre: 05A_fragmentation_isolation_stepA.js
 * Descripción: Paso A del cálculo de aislamiento de parches. Prepara la
 *              máscara de vegetación nativa a la RESOLUCIÓN que necesita el
 *              resto de la cadena de aislamiento: 100 m.
 *
 *              Se usa 100 m porque a esa resolución 1 píxel = 1 ha, y el
 *              conteo de píxeles conectados (05B) equivale al área del parche
 *              en hectáreas.
 *
 * Entradas (GEE):
 *   DEGRADACION/.../BETA/nativeMask_col1_v1
 *     (asset multibanda de 02A, banda classification_YYYY, binario 1/0, 30 m)
 *
 * Salidas (GEE):
 *   DEGRADACION/.../BETA/PROCESS/05_isolation/natural_mask_100m_col{N}_v{V}
 *     → ee.Image multi-banda: natural_YYYY (int16, 100 m)
 *
 * Autor original: dhemerson.costa@ipam.org.br
 * Adaptación Colombia: mapbiomas-colombia
 * Fecha: 2026-07
****/

// ============================================================
// PARÁMETROS GENERALES
// ============================================================

var collectionId = 1;   // colección de MapBiomas Colombia (insumo LULC/nativo)
var version_out  = 2;

var PROCESS_ROOT = 'projects/mapbiomas-colombia/assets/DEGRADACION/COLECCION1/BETA/PROCESS/';

// Años a procesar (deben existir como banda classification_YYYY en el asset
// de 02A)
var years_list = [
  1985, 1986, 1987, 1988, 1989, 1990, 1991, 1992, 1993, 1994, 1995,
  1996, 1997, 1998, 1999,
  2000, 2001, 2002, 2003, 2004, 2005, 2006,
  2007, 2008, 2009, 2010, 2011, 2012, 2013,
  2014, 2015, 2016, 2017, 2018, 2019, 2020,
  2021, 2022, 2023, 2024, 2025
];

// ============================================================
// CARGA DEL INSUMO — máscara nativa nacional de 02A
// ============================================================

var nativeMask = ee.Image(
  'projects/mapbiomas-colombia/assets/DEGRADACION/COLECCION1/BETA/nativeMask_col1_v1'
);
print('Máscara nativa (30 m, de 02A):', nativeMask);

var colombia = ee.FeatureCollection(
  'users/mapbiomas_andessur/2024/Lim_Colombia'
).geometry().bounds();

// ============================================================
// RE-PROYECCIÓN A 100 M, AÑO POR AÑO
// ============================================================
// Remuestreo por vecino más cercano (default): conserva los valores 1/0

var naturalMask100m = ee.Image([]);

years_list.forEach(function (year_j) {

  var natural_ano = nativeMask
    .select('classification_' + year_j)
    .reproject({ crs: 'EPSG:4326', scale: 100 })
    .rename('natural_' + year_j);

  naturalMask100m = naturalMask100m.addBands(natural_ano);

});

naturalMask100m = naturalMask100m.toInt16();

print('naturalMask100m:', naturalMask100m);
Map.addLayer(naturalMask100m.select('natural_2024'), {}, 'natural_2024 (100 m)', false);

// ============================================================
// EXPORTACIÓN
// ============================================================

var task_name = 'natural_mask_100m_col' + collectionId + '_v' + version_out;

Export.image.toAsset({
  image: naturalMask100m,
  description: task_name,
  assetId: PROCESS_ROOT + '05_isolation/' + task_name,
  region: colombia,
  scale: 100,
  pyramidingPolicy: { '.default': 'mode' },
  maxPixels: 1e13,
  priority: 999
});
