#!/usr/bin/env Rscript
# =============================================================
# Nombre: 03A_fragmentation_id_size.R
# Descripción: Calcula el ID único de cada parche de vegetación
#              nativa (r.clump) y su área total en hectáreas
#              (r.stats.zonal) usando GRASS GIS sobre el raster nacional
#              completo. Se ejecuta un proceso por año, paralelizable con
#              GNU parallel. Cada año usa mucho disco y memoria; subir -j
#              solo si hay espacio:
#
#   parallel -j 2 Rscript 03A_fragmentation_id_size.R ::: $(seq 1985 2025)
#
# También acepta varios años en una sola invocación:
#
#   Rscript 03A_fragmentation_id_size.R 1985 1986 1987
#
# Sin argumentos, usa years_list (más abajo).
#
# Entradas:
#   ./tif/nativeMask-classification_YYYY.tif
#   Si el archivo no existe localmente, se descarga de GCS con la
#   service account ./key.json.
# Salidas:
#   ./results/03A/fragment_id_YYYY.tif
#   ./results/03A/fragment_area_YYYY.tif
#
# Autor original: dhemerson.costa@ipam.org.br
# Adaptación Colombia: mapbiomas-colombia
# Fecha: 2026-05
# =============================================================

# ---- Años a procesar ----
# Se usa solo si el script se invoca sin argumentos.
years_list <- c(
  1985,1986,1987,1988,1989,1990,1991,1992,1993,1994,1995,
  1996,1997,1998,1999,
  2000,2001,2002,2003,2004,2005,2006,
  2007,2008,2009,2010,2011,2012,2013,
  2014,2015,2016,2017,2018,2019,2020,
  2021,2022,2023,2024,2025
)

args  <- commandArgs(trailingOnly = TRUE)
years <- if (length(args) > 0) args else as.character(years_list)

# ---- Qué generar ----
# c("id", "area") = ambos (default). c("id") o c("area") = sólo uno.
# El ID siempre se calcula (SUMA_ZONAL lo necesita); esto controla qué se
# exporta y si corren los pasos exclusivos de área (MASCARA, AREA_CELDA,
# SUMA_ZONAL, REMOVER_MASCARA).
generate_outputs <- c("id", "area")

if (length(generate_outputs) == 0 || !all(generate_outputs %in% c("id", "area"))) {
  stop("generate_outputs debe ser c('id'), c('area') o c('id', 'area')")
}

suppressPackageStartupMessages(library(rgrass))

# -------------------------------------------------------------
# DESCARGA DE ENTRADA (GCS)
# -------------------------------------------------------------
# Se descarga sólo el TIF de cada año a procesar.

bucket_name      <- "mbcolombia-degradacion"
gcs_input_prefix <- "AUXILIARES/DEGRADACION/COL_3/temp"
gcs_key_file     <- "key.json"

# Subida de resultados a GCS (fragment_id y fragment_area en el mismo prefijo)
upload_to_gcs     <- TRUE
gcs_output_prefix <- "AUXILIARES/DEGRADACION/COL_3/results_03A"

# Borra grassdata/COL3_<year> al terminar (es la base interna de GRASS).
# FALSE para conservarla y revisar capas intermedias.
cleanup_grassdata <- TRUE

dir.create("./tif", showWarnings = FALSE, recursive = TRUE)

if (file.exists(gcs_key_file)) {
  suppressPackageStartupMessages(library(googleCloudStorageR))
  googleCloudStorageR::gcs_auth(gcs_key_file)
}

download_input_if_missing <- function(year) {
  dest_path <- paste0("./tif/nativeMask-classification_", year, ".tif")
  if (file.exists(dest_path)) return(dest_path)

  if (!file.exists(gcs_key_file)) {
    stop(paste0("Archivo de entrada no encontrado: ", dest_path,
                "\nTampoco hay ", gcs_key_file, " en el directorio de trabajo para descargarlo de GCS."))
  }

  object_name <- paste0(gcs_input_prefix, "/nativeMask-classification_", year, ".tif")
  cat("Descargando", object_name, "...\n")
  googleCloudStorageR::gcs_get_object(object_name, bucket = bucket_name,
                                       saveToDisk = dest_path, overwrite = TRUE)
  if (!file.exists(dest_path)) stop(paste("No se pudo descargar:", object_name))
  dest_path
}

# -------------------------------------------------------------
# CONFIGURACIÓN COMÚN (no depende del año)
# -------------------------------------------------------------

grass_exec <- Sys.which("grass")
if (grass_exec == "") stop("No se encontró el ejecutable de GRASS GIS en el PATH")

grass_path <- system("grass --config path", intern = TRUE)

gisDbase <- "./grassdata"
dir.create(gisDbase, showWarnings = FALSE, recursive = TRUE)

results_dir <- "./results/03A"
dir.create(results_dir, showWarnings = FALSE, recursive = TRUE)

log_dir <- "logs"
dir.create(log_dir, recursive = TRUE, showWarnings = FALSE)

mapset_name <- "PERMANENT"

# -------------------------------------------------------------
# PROCESAMIENTO POR AÑO
# -------------------------------------------------------------

process_year <- function(year) {

  log_file <- file.path(log_dir, paste0(year, ".log"))

  log_message <- function(msg) {
    timestamp <- format(Sys.time(), "%Y-%m-%d %H:%M:%S", tz = "America/Bogota")
    line <- paste0("[", timestamp, "] ", msg, "\n")
    cat(line)
    cat(line, file = log_file, append = TRUE)
  }

  log_step <- function(step, expr) {
    log_message(paste("----", step, "START ----"))
    # Captura los warnings en el momento en que ocurren para que queden en el log
    result <- withCallingHandlers(
      tryCatch(
        expr,
        error = function(e) {
          log_message(paste("ERROR en", step, ":", e$message))
          stop(e)
        }
      ),
      warning = function(w) {
        log_message(paste("WARNING en", step, ":", conditionMessage(w)))
        invokeRestart("muffleWarning")
      }
    )
    log_message(paste("----", step, "END ----"))
    return(result)
  }

  log_message(paste("===== Procesando año", year, "====="))

  year_t0 <- Sys.time()
  on.exit({
    # on.exit: la limpieza corre aunque falle un paso posterior
    if (cleanup_grassdata && exists("location_path", inherits = FALSE) &&
        dir.exists(location_path)) {
      unlink(location_path, recursive = TRUE)
      log_message(paste0("Limpieza local: borrado ", location_path))
    }
    dt_sec <- round(as.numeric(difftime(Sys.time(), year_t0, units = "secs")), 1)
    log_message(paste0("===== Año ", year, " — duración total: ", dt_sec,
                        "s (", round(dt_sec / 60, 1), " min) ====="))
  })

  location_name <- paste0("COL3_", year)
  location_path <- file.path(gisDbase, location_name)

  input_raster <- download_input_if_missing(year)

  output_fragment_id   <- file.path(results_dir, paste0("fragment_id_",   year, ".tif"))
  output_fragment_area <- file.path(results_dir, paste0("fragment_area_", year, ".tif"))

  want_id   <- "id"   %in% generate_outputs
  want_area <- "area" %in% generate_outputs

  needed_outputs <- c(
    if (want_id)   output_fragment_id,
    if (want_area) output_fragment_area
  )

  # Si los resultados ya existen localmente se salta GRASS; la subida a GCS
  # corre igual.
  already_done <- all(file.exists(needed_outputs))

  if (already_done) {
    log_message("Outputs ya existen localmente. Saltando cómputo GRASS.")
  } else {

  # -------------------------------------------------------------
  # 01 CREAR LOCATION GRASS
  # -------------------------------------------------------------

  log_step("CREAR_LOCATION", {

    if (!dir.exists(location_path)) {

      cmd <- sprintf(
        "%s -c %s %s -e",
        shQuote(grass_exec),
        shQuote(input_raster),
        shQuote(location_path)
      )

      status <- system(cmd)
      if (status != 0) stop("Falló la creación de la GRASS location")
    }

  })

  # -------------------------------------------------------------
  # 02 INICIALIZAR GRASS
  # -------------------------------------------------------------

  log_step("INICIALIZAR_GRASS", {

    initGRASS(
      gisBase  = grass_path,
      home     = tempdir(),
      gisDbase = gisDbase,
      location = location_name,
      mapset   = mapset_name,
      override = TRUE
    )

  })

  # -------------------------------------------------------------
  # 03 IMPORTAR RASTER
  # -------------------------------------------------------------

  base_name   <- paste0("nativeMask_", year)
  fragment    <- paste0(base_name, "_fragment")
  fragment_id <- paste0(base_name, "_fragment_id")
  area_cell   <- paste0(fragment, "_area_cell")
  area_map    <- paste0(fragment, "_area")

  log_step("IMPORTAR_RASTER", {

    execGRASS(
      "r.in.gdal",
      flags = c("overwrite", "o"),
      parameters = list(
        input  = input_raster,
        output = base_name
      )
    )

    rlist <- execGRASS("g.list", parameters = list(type = "raster"), intern = TRUE)
    if (!(base_name %in% rlist)) stop("La importación del raster falló")

  })

  # -------------------------------------------------------------
  # 04 DEFINIR REGIÓN
  # -------------------------------------------------------------

  log_step("DEFINIR_REGION", {

    execGRASS(
      "g.region",
      parameters = list(raster = base_name, align = base_name)
    )

  })

  # -------------------------------------------------------------
  # 05 CREAR BINARIO (1 = nativo, null = no nativo)
  # -------------------------------------------------------------

  log_step("CREAR_BINARIO", {

    execGRASS(
      "r.mapcalc",
      flags = "overwrite",
      parameters = list(
        expression = sprintf("%s = if(%s == 1, 1, null())", fragment, base_name)
      )
    )

  })

  # -------------------------------------------------------------
  # 06 CLUMP — asignar ID único a cada parche conectado
  # -------------------------------------------------------------

  log_step("CLUMP", {

    execGRASS(
      "r.clump",
      flags = c("overwrite", "d"),   # -d incluye conectividad diagonal (8 vecinos)
      parameters = list(
        input  = fragment,
        output = fragment_id
      )
    )

  })

  # -------------------------------------------------------------
  # 07 MÁSCARA — restringir cálculos a píxeles nativos
  # (07-10 sólo corren si se pide "area" — el ID no los necesita)
  # -------------------------------------------------------------

  if (want_area) {
    log_step("MASCARA", {

      execGRASS(
        "r.mask",
        flags = "overwrite",
        parameters = list(raster = fragment)
      )

    })

    # -------------------------------------------------------------
    # 08 ÁREA POR CELDA (en hectáreas)
    # -------------------------------------------------------------

    log_step("AREA_CELDA", {

      execGRASS(
        "r.mapcalc",
        flags = "overwrite",
        parameters = list(
          expression = sprintf("%s = area()/10000.0", area_cell)
        )
      )

    })

    # -------------------------------------------------------------
    # 09 SUMA ZONAL — área total por parche
    # -------------------------------------------------------------

    log_step("SUMA_ZONAL", {

      execGRASS(
        "r.stats.zonal",
        flags = "overwrite",
        parameters = list(
          base   = fragment_id,
          cover  = area_cell,
          method = "sum",
          output = area_map
        )
      )

      # Convertir a entero
      execGRASS(
        "r.mapcalc",
        flags = "overwrite",
        parameters = list(
          expression = sprintf("%s = int(%s)", area_map, area_map)
        )
      )

    })

    # -------------------------------------------------------------
    # 10 REMOVER MÁSCARA
    # -------------------------------------------------------------

    log_step("REMOVER_MASCARA", {
      execGRASS("r.mask", flags = "r")
    })
  }

  # -------------------------------------------------------------
  # 11 EXPORTAR
  # -------------------------------------------------------------

  log_step("EXPORTAR", {

    if (want_id) {
      execGRASS(
        "r.out.gdal",
        flags = c("overwrite", "c"),
        parameters = list(
          input     = fragment_id,
          output    = output_fragment_id,
          createopt = "COMPRESS=DEFLATE,BIGTIFF=YES"
        )
      )
    }

    if (want_area) {
      execGRASS(
        "r.out.gdal",
        flags = c("overwrite", "c"),
        parameters = list(
          input     = area_map,
          output    = output_fragment_area,
          createopt = "COMPRESS=DEFLATE,BIGTIFF=YES"
        )
      )
    }

  })

  # -------------------------------------------------------------
  # 12 LIMPIEZA
  # -------------------------------------------------------------

  log_step("LIMPIEZA", {

    rasters_to_remove <- c(base_name, fragment, fragment_id)
    if (want_area) rasters_to_remove <- c(rasters_to_remove, area_cell, area_map)

    execGRASS(
      "g.remove",
      flags = "f",
      parameters = list(
        type = "raster",
        name = paste(rasters_to_remove, collapse = ",")
      )
    )

  })

  } # fin de `if (!already_done)`

  # -------------------------------------------------------------
  # 11B SUBIR A GCS (si upload_to_gcs=TRUE; la service account necesita
  # permiso de escritura)
  # -------------------------------------------------------------

  if (upload_to_gcs) {
    log_step("SUBIR_GCS", {

      # Cada archivo en su propio tryCatch. Si el objeto ya existe se borra
      # antes de subir: sobrescribir rompe la subida resumable de gcs_upload()
      # ("Couldn't get upload status").
      upload_one <- function(path) {
        object_name <- paste0(gcs_output_prefix, "/", basename(path))
        tryCatch({
          existing <- googleCloudStorageR::gcs_list_objects(bucket = bucket_name, prefix = object_name)
          if (object_name %in% existing$name) {
            googleCloudStorageR::gcs_delete_object(object_name, bucket = bucket_name)
            log_message(paste0("Borrado objeto existente antes de subir: ", object_name))
          }
          googleCloudStorageR::gcs_upload(
            path, bucket = bucket_name, name = object_name,
            type = "image/tiff", predefinedAcl = "bucketLevel"
          )
          log_message(paste0("Subido: gs://", bucket_name, "/", object_name))
        }, error = function(e) {
          stop(paste0("Falló subiendo ", object_name, ": ", conditionMessage(e)))
        })
      }

      if (want_id)   upload_one(output_fragment_id)
      if (want_area) upload_one(output_fragment_area)
    })
  }

  log_message(paste("===== Año", year, "finalizado con ÉXITO ====="))
}

for (year in years) {
  process_year(year)
}
