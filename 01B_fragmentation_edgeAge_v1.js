/****
 * Nombre: 01B_fragmentation_edgeAge_v1.js
 * Descripción: Calcula la edad del borde (edge age) a partir del asset país
 *              generado por 01A_fragmentation_edgeArea_v1.js — un único
 *              ee.Image multi-banda (edge_YYYY) que cubre todos los biomas
 *              de Colombia. La edad del borde representa cuántos años
 *              consecutivos un píxel ha permanecido como borde.
 *
 * Entradas (GEE):
 *   DEGRADACION/.../BETA/PROCESS/01_edge_area/edgeArea_col{ID}_v{version_in}
 *     → ee.Image multi-banda (de 01A_fragmentation_edgeArea_v1.js)
 *
 * Salidas (GEE):
 *   DEGRADACION/.../BETA/PROCESS/01_edge_age/edgeAge_col{ID}_v{version_out}
 *     → ee.Image multi-banda (int8): edge_age_YYYY (años consecutivos como
 *       borde), un único asset para todo el país.
 *
 * Autor original: dhemerson.costa@ipam.org.br
 * Adaptación Colombia: mapbiomas-colombia
 * Fecha: 2026-08
****/

// ============================================================
//   CONFIGURACIÓN DE PARÁMETROS
// ============================================================

var params = {
  collectionId: 3,
  version_in: 1,   // Versión del asset de 01A_fragmentation_edgeArea_v1.js
  version_out: 1
};

// Años a procesar — deben ser un subconjunto de los años que existen como
// bandas (edge_YYYY) en el asset de entrada (los mismos que estaban activos
// en years_list al correr 01A_fragmentation_edgeArea_v1.js). El primer año
// de la lista se toma como año base (sin acumulación de edad).
var years = [
  // 1985, 1986, 1987, 1988, 1989, 1990,
  // 1991, 1992, 1993, 1994, 1995, 1996, 1997, 1998,
  // 1999, 2000, 2001, 2002, 2003, 2004, 2005,
  // 2006, 2007, 2008, 2009, 2010, 2011, 2012,
  // 2013, 2014, 2015, 2016, 2017, 2018, 2019,
  // 2020, 2021, 2022, 2023, 2024
];

var first_year = years[0];

// ============================================================
//   CARGA DEL ASSET PAÍS DE EDGE AREA (01A_v1)
// ============================================================

var assetCountry = 'users/mapbiomas_andessur/2024/Lim_Colombia';
var colombia = ee.FeatureCollection(assetCountry).geometry().bounds();

var edgeAreaPath = 'projects/mapbiomas-colombia/assets/DEGRADACION/COLECCION1/BETA/PROCESS/01_edge_area/' +
  'edgeArea_col' + params.collectionId + '_v' + params.version_in;

// Un único ee.Image multi-banda (edge_YYYY) para todo el país
var edge_area = ee.Image(edgeAreaPath);

print('Asset de entrada (edge area país):', edge_area);

// ============================================================
//   CÁLCULO DE LA EDAD DEL BORDE (EDGE AGE)
// ============================================================

// Inicializar imagen vacía para almacenar las edades
var ages_i = ee.Image([]);

years.forEach(function (year_j) {

  // Binarizar la banda del año (1 = borde, 0/máscara = no borde)
  var edge_ij_bin = edge_area.select('edge_' + year_j).gte(1);

  if (year_j === first_year) {

    // Año base: se toma directamente la imagen binaria
    ages_i = ages_i.addBands(edge_ij_bin)
      .rename('edge_age_' + year_j)
      .unmask(0);

  } else {

    var age_past = ages_i.select('edge_age_' + String(year_j - 1));

    // Reglas de actualización:
    //  - Si no hay borde antes ni ahora → 0
    //  - Si el píxel deja de ser borde → 0
    //  - Si el píxel es borde nuevo → 1
    //  - Si sigue siendo borde → edad anterior + 1
    var age_ij = ee.Image(0)
      .where(edge_ij_bin.eq(0).and(age_past.eq(0)), 0)
      .where(edge_ij_bin.eq(0).and(age_past.gte(1)), 0)
      .where(edge_ij_bin.eq(1).and(age_past.eq(0)), edge_ij_bin)
      .where(edge_ij_bin.eq(1).and(age_past.gte(1)), age_past.add(edge_ij_bin))
      .rename('edge_age_' + year_j);

    ages_i = ages_i.addBands(age_ij);

  }

});

// Aplicar máscara (ocultar valores nulos o cero)
ages_i = ages_i.selfMask();

// ============================================================
//   VISUALIZACIÓN
// ============================================================

print('Edge age Colombia (todos los años):', ages_i);

var last_year = years[years.length - 1];

if (last_year !== undefined) {
  Map.addLayer(ages_i.select('edge_age_' + last_year).clip(colombia),
    { palette: ['green', 'yellow', 'red'], min: 1, max: 25 },
    'Edad del borde ' + String(last_year) + ' - Colombia');
}
Map.addLayer(ages_i.clip(colombia), {}, 'Serie temporal de edad de borde', false);

// ============================================================
//   EXPORTACIÓN
// ============================================================

var recipe = ages_i.int8()
  .set('territory', 'COLOMBIA')
  .set('collection_id', params.collectionId)
  .set('version', params.version_out)
  .set('description', 'EDGE AGE');

var task_name = 'edgeAge_col' + params.collectionId + '_v' + params.version_out;

Export.image.toAsset({
  image: recipe,
  description: task_name,
  assetId: 'projects/mapbiomas-colombia/assets/DEGRADACION/COLECCION1/BETA/PROCESS/01_edge_age/' +
    task_name,
  region: colombia,
  scale: 30,
  maxPixels: 1e13,
  priority: 999
});
