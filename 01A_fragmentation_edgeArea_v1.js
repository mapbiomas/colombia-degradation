/****
 * Nombre: 01A_fragmentation_edgeArea_v1.js
 * Descripción: Calcula las áreas de borde (edge area) asociadas al proceso
 *              de fragmentación de coberturas naturales, procesando TODAS
 *              las regiones biogeográficas (biomas) de Colombia en una sola
 *              corrida ("nivel país"), en lugar de una región a la vez.
 *              Para cada bioma se usan sus propias clases de vegetación
 *              nativa y clases ignoradas (misma lógica de diccionarios que
 *              02A_utils_nativeMask.js). El resultado de todos los años se
 *              acumula en un único ee.Image multi-banda y se exporta en una
 *              sola tarea para todo el país, replicando la estructura del
 *              script original de Brasil (01a_fragmentation_edgeArea.js).
 *
 * Entradas (GEE):
 *   LULC: projects/mapbiomas-colombia/assets/LULC/COLECCION3/INTEGRACION/COLOMBIA-1
 *   Vector de regiones: DATOS_AUXILIARES/.../regiones_class_macro (id_bioma)
 *
 * Salidas (GEE):
 *   DEGRADACION/.../BETA/PROCESS/01_edge_area/edgeArea_col{ID}_v{version}
 *     → ee.Image multi-banda (int16): edge_YYYY (distancia en m al límite
 *       antrópico más cercano, hasta params.limit_dist)
 *
 * Autor original: dhemerson.costa@ipam.org.br / mrosa@arcplan.com.br
 * Adaptación Colombia: mapbiomas-colombia
 * Fecha: 2026-08
****/

// ============================================================
// PARÁMETROS GENERALES
// ============================================================

var params = {
  collectionId: 3,   // Colección de MapBiomas Colombia
  version: 1,         // Versión del output

  // Distancia euclidiana del kernel (m) y límite del efecto de borde (m)
  // Valores del método original de Brasil
  dist_ecuclidian: 7500,
  limit_dist: 7000,

  // Clases de vegetación nativa por región
  // 3 (bosque), 5 (manglar), 6 (bosque inundable), 11 (humedal), 12 (pastizal), 49, 50
  native_classes: {
    'Amazonia':         [3, 5, 6,],
    'Andes':            [3, 5, 6,],
    'Caribe':           [3, 5, 6, 49, 11, 50],
    'Caribe Insular':   [3, 5, 6, 49, 11, 50],
    'Orinoquia':        [3, 5, 6, 12],
    'Pacifico':         [3, 5, 6],
    'Pacifico insular': [3, 5, 6]
  },

  // Clases ignoradas: no generan efecto de borde
  // 13 (otras no forestales), 29 (afloramiento rocoso), 32 (planicie salina), 33 (agua)
  ignore_classes: {
    'Amazonia':         [11, 13, 29, 32],
    'Andes':            [11, 13, 29, 32, 82, 81],
    'Caribe':           [11, 13, 29, 32],
    'Caribe Insular':   [11, 13, 29, 32],
    'Orinoquia':        [11, 13, 29, 32],
    'Pacifico':         [11, 13, 29, 32],
    'Pacifico insular': [11, 13, 29, 32]
  }
};

// ============================================================
// CONFIGURACIÓN DE VARIABLES
// ============================================================

var collectionId    = params.collectionId;
var version          = params.version;
var native_classes  = params.native_classes;
var ignore_classes  = params.ignore_classes;

// Años a procesar — descomentar los años deseados antes de correr
var years_list = [
  1985, 1986, 1987, 1988, 1989, 1990,
  1991, 1992, 1993, 1994, 1995, 1996, 1997, 1998,
  1999, 2000, 2001, 2002, 2003, 2004, 2005,
  2006, 2007, 2008, 2009, 2010, 2011, 2012,
  2013, 2014, 2015, 2016, 2017, 2018, 2019,
  2020, 2021, 2022, 2023, 
  2024
];

// Años para los que se cargan las capas de QA (mosaicos, paleta,
// integración, edge area) en el mapa. Subconjunto de years_list; el
// cálculo y la exportación se hacen para todos los años de years_list.
var years_to_visualize = [
  2024
];

// Códigos numéricos de cada región (id_bioma en el vector)
var regiones_codigo = {
  'Amazonia':         1,
  'Andes':            2,
  'Caribe':           3,
  'Caribe Insular':   4,
  'Orinoquia':        5,
  'Pacifico':         6,
  'Pacifico insular': 7
};

var regiones_name = Object.keys(regiones_codigo);

// ============================================================
// CARGA DE MÓDULOS AUXILIARES (leyenda, paleta, mosaicos)
// ============================================================

var leyendaPanel = require(
'users/kahuertas/mapbiomas-colombia:mapbiomas-colombia/collection-4/utils/leyendaC4'
);
var palette = require('users/kahuertas/mapbiomas-colombia:mapbiomas-colombia/collection-4/modules/Palettes.js').get('colombiaCol4');
var paths_functions = require('users/kahuertas/mapbiomas-colombia:mapbiomas-colombia/collection-4/modules/CollectionFunctions.js');
var paths_directory = require('users/kahuertas/mapbiomas-colombia:mapbiomas-colombia/collection-4/modules/CollectionDirectories.js').paths;

var getMosaic = paths_functions.getMosaic;

// ============================================================
// CARGA DE VECTORES Y RASTER DE REGIONES
// ============================================================

var pathRegion = 'projects/mapbiomas-colombia/assets/DATOS_AUXILIARES/VECTORES/CAPAS_AREAS/regiones_class_macro';

var regiones_class = ee.FeatureCollection(pathRegion);

// Geometría de Colombia completa (todas las regiones)
var assetCountry = 'users/mapbiomas_andessur/2024/Lim_Colombia';

var colombia = ee.FeatureCollection(assetCountry)
                    .geometry().bounds();

Map.addLayer(regiones_class, {}, 'Regiones', false);

// ============================================================
// PRE-CÁLCULO POR BIOMA (region_filter, raster de máscara y mosaicos)
// ============================================================

var region_filters   = {};
var biomes_by_region = {};
var mosaics_by_region = {};

regiones_name.forEach(function (region_k) {

  // Filtrar el vector de regiones al bioma actual 
  var region_filter_k = regiones_class
    .filter(ee.Filter.eq('id_bioma', regiones_codigo[region_k]));
  region_filters[region_k] = region_filter_k;

  // Convertir el bioma a raster 
  var regionesRaster_k = region_filter_k.reduceToImage({
    properties: ['id_bioma'],
    reducer: ee.Reducer.first()
  });
  biomes_by_region[region_k] = regionesRaster_k;

  // Mosaicos Landsat/Sentinel del bioma
  mosaics_by_region[region_k] = getMosaic(region_filter_k);

});

// ============================================================
// PROCESAMIENTO POR AÑO Y POR BIOMA
// ============================================================

var recipe = ee.Image([]);

years_list.forEach(function (year_j) {

  // Imagen inicial del año (acumula el borde de todos los biomas)
  var edge_degrad_year = ee.Image(0);

  // Cargar la colección de cobertura terrestre del año
  var collection = ee.Image('projects/mapbiomas-colombia/assets/LULC/COLECCION3/INTEGRACION/COLOMBIA-1')
    .select('classification_' + year_j);

  // Para cada bioma, aplicar sus clases nativas/ignoradas específicas
  regiones_name.forEach(function (region_k) {

    var region_filter_k = region_filters[region_k];
    var biomes_k = biomes_by_region[region_k];

    // Máscara de vegetación nativa + clases ignoradas, restringida al bioma
    var native_mask = collection
      .remap({
        from: native_classes[region_k].concat(ignore_classes[region_k]),
        to: native_classes[region_k].concat(ignore_classes[region_k]),
        defaultValue: 21
      })
      .updateMask(biomes_k);

    // Filtrar la colección para mantener solo clases naturales del bioma
    var collection_i = collection.updateMask(native_mask.neq(21));

    // Identificar áreas antrópicas (base para el cálculo del borde)
    var anthropogenic = native_mask.updateMask(native_mask.eq(21));

    // Calcular el efecto de borde
    var edge = anthropogenic.distance(ee.Kernel.euclidean(params.dist_ecuclidian, 'meters'), false);

    // Eliminar bordes sobre clases ignoradas del bioma
    ignore_classes[region_k].forEach(function (class_m) {
      edge = edge.updateMask(collection_i.neq(class_m));
    });

    // Limitar el efecto de borde acumulado a params.limit_dist
    edge_degrad_year = edge_degrad_year.updateMask(edge_degrad_year.lte(params.limit_dist));

    // Integrar el borde del bioma en la imagen del año
    edge_degrad_year = edge_degrad_year.blend(edge).selfMask();

    // Mosaico e imagen de cobertura del bioma+año
    // Solo se cargan al mapa para los años listados en years_to_visualize.
    if (years_to_visualize.indexOf(year_j) !== -1) {

      var mosaic_year_k = mosaics_by_region[region_k]
        .filter(ee.Filter.eq('year', year_j))
        .mosaic()
        .clip(region_filter_k);

      Map.addLayer(mosaic_year_k,
                          { bands: ['swir1_median', 'nir_median', 'red_median'], gain: [0.08, 0.06, 0.2] },
                          'Mosaic_Green ' + region_k + ' ' + String(year_j), false);
      Map.addLayer(mosaic_year_k,
                          { bands: ['nir_median',  'swir1_median','red_median'], gain: [0.06, 0.08, 0.2] },
                          'Mosaic_Red ' + region_k + ' ' + String(year_j), false);

      Map.addLayer(collection.clip(region_filter_k), { min: 0, max: palette.length - 1, palette: palette }, 'Integración ' + region_k + ' ' + String(year_j), false);

    }

  });

  // Configurar propiedades del resultado del año
  edge_degrad_year = edge_degrad_year
    .rename('edge_' + year_j)
    .set('territory', 'COLOMBIA')
    .set('collection_id', collectionId)
    .set('version', version)
    .set('year', year_j)
    .set('description', 'Área de borde (Edge Area)');

  if (years_to_visualize.indexOf(year_j) !== -1) {
    Map.addLayer(
      edge_degrad_year.round().int16(),
      { palette: ['red', 'yellow', 'green'], min: 1, max: params.limit_dist },
      'edge area ' + String(year_j),
      false
    );
  }

  // Acumular la banda del año en la receta final
  recipe = recipe.addBands(edge_degrad_year);

});

// ============================================================
// EXPORTACIÓN
// ============================================================

recipe = recipe.round().int16();
print('Edge area Colombia (todos los años):', recipe);

var task_name = 'edgeArea_col' + collectionId + '_v' + version;

Export.image.toAsset({
  image: recipe,
  description: task_name,
  assetId: 'projects/mapbiomas-colombia/assets/DEGRADACION/COLECCION1/BETA/PROCESS/01_edge_area/' +
    task_name,
  region: colombia,
  scale: 30,
  maxPixels: 1e13,
  priority: 999
});
