# MapBiomas Colombia — Módulo de Degradación
**Colección 1 de Degradación · LULC Colección 4 · Años 1985–2025**

*[English version](README.md)*

| | |
|---|---|
| **Proyecto GEE** | `mapbiomas-colombia` |
| **Bucket GCS** | `gs://mbcolombia-degradacion/AUXILIARES/DEGRADACION/COL_3/` |
| **Raíz de assets GEE** | `projects/mapbiomas-colombia/assets/DEGRADACION/COLECCION1/BETA/` |
| **LULC de entrada** | `projects/mapbiomas-colombia/assets/LULC/COLECCION4/INTEGRACION/COLOMBIA-1` |

Este README explica **cómo correr cada script** del módulo.

---

## Flujo

```mermaid
flowchart TD
    LULC["MapBiomas Col4 (LULC)"]

    LULC --> S01["01 · Efecto de borde"]
    LULC --> S02["02 · Máscara nativa"]
    LULC --> S06["06 · Veg. secundaria"]

    S02 --> S03["03 · ID y tamaño de parche"]
    S02 --> S04["04 · Morfología"]
    S02 --> S05["05 · Aislamiento"]
```

---

## Dos entornos de ejecución

| Entorno | Scripts | Cómo correr |
|---|---|---|
| **GEE Code Editor** (`.js`) | `01A, 01B, 02A, 02B, 03C, 04C, 05A–05D, 06` | Pegar el contenido del archivo en [code.earthengine.google.com](https://code.earthengine.google.com/), ajustar los parámetros al inicio del script, hacer clic en **Run**, y para las exportaciones ir a la pestaña **Tasks** y correr cada `Export.image.toAsset(...)` generado |
| **R + GRASS GIS** (`.R`) | `03A, 03B, 04A, 04B` | `Rscript <script>.R [años]` desde la carpeta `colombia-degradation/` (o *Source* en RStudio) |

### Requisitos para los scripts R

- R con los paquetes `rgrass`, `terra`, `sf`, `googleCloudStorageR`, `rgee` y `jsonlite`.
- GRASS GIS 8.x disponible en el `PATH` (`grass --config path` debe funcionar). Lo usan 03A y 04A.
- CLI `earthengine` (`pip install earthengine-api`). Lo usan 03B y 04B.
- Llave de service account guardada como `colombia-degradation/key.json` (no commitear). La cuenta necesita **Storage Object Admin** en el bucket, y **Earth Engine Resource Writer** y **Service Usage Consumer** en `mapbiomas-colombia`.

Todos los comandos de abajo se corren desde dentro de la carpeta `colombia-degradation/`.

---

## Cómo correr cada paso

### 01 — Efecto de borde (GEE)
```
01A_fragmentation_edgeArea_v1.js / _v2.js   → editar params (región, años) → Run → Tasks
01B_fragmentation_edgeAge_v1.js / _v2.js    → editar params (región, años) → Run → Tasks
```
Salida (v2): `01_edge_area/EDGE-AREA-RRRR-YYYY-V`, `01_edge_age/EDGE-AGE-RRRR-YYYY-V`

### 02 — Máscara nativa (GEE)
```
02A_utils_nativeMask.js       → Run → Tasks (genera BETA/nativeMask_col1_v1)
02B_utils_exportToBucket.js   → definir exportTarget ('gcs'/'drive') → Run → Tasks
```
`02C_utils_mosaicTIFF.ipynb` y `02D_utils_ingestTIFF.R` no se necesitan
para Colombia: 02B ya exporta un TIF por año, y 03A los lee directamente de
GCS.

### 03 — ID y tamaño de parche (R + GEE)

**03A — uno o varios años:**
```bash
Rscript 03A_fragmentation_id_size.R 1985
Rscript 03A_fragmentation_id_size.R 1985 1986 1987
```

**03A — en paralelo** (GNU parallel, un proceso por año):
```bash
parallel -j 4 Rscript 03A_fragmentation_id_size.R ::: $(seq 1985 2025)
```

**03B — subir a GEE** (editar antes `years_list` / `upload_outputs` en el script):
```bash
Rscript 03B_uploadToGEE.R
```

```
03C_patchID_patchSize_formatAsset.js   → GEE Code Editor → Run → Tasks
```
Salida: `results/03A/fragment_id_YYYY.tif` + `fragment_area_YYYY.tif` (local
y GCS `results_03A/`); GEE `03_patch-id_col4/`, `03_patch-size_col4/`, y
tras 03C: `degradation_patch_id_col1_v2` / `degradation_patch_size_col1_v2`.

### 04 — Morfología / MSPA (R + GEE)

**04A — GRASS, país completo, un año a la vez:**
```bash
Rscript 04A_fragmentation_morphology.R 1985
Rscript 04A_fragmentation_morphology.R 1985 1986 1987
```
Cada año importa el raster nacional completo en GRASS y usa mucho disco
(`grassdata/`). Correr primero un solo año y revisar cuánto espacio
necesita antes de lanzar varios.

**04B — subir a GEE:**
```bash
Rscript 04B_morphology_uploadToGEE.R
Rscript 04B_morphology_uploadToGEE.R 1985 1986
```

```
04C_morphology_formatAsset.js   → GEE Code Editor → Run → Tasks
```
Salida: `results/04A/morphology_YYYY.tif` (valores de píxel 0–6 — clases
MSPA, ver el encabezado de `04A_fragmentation_morphology.R` para el
significado de cada una); GEE `04_morphology_col4/` y, tras 04C,
`degradation_morphology_col1_v2`.

### 05 — Aislamiento (GEE)
```
05A_fragmentation_isolation_stepA.js   → reproyecta la máscara nativa a 100 m
05B_fragmentation_isolation_stepB.js   → connectedPixelCount() = tamaño de parche
05C_fragmentation_isolation_stepC.js   → distancia euclidiana a bloques fuente
05D_fragmentation_isolation_stepD_v2.js → combina tamaño + distancia + tamaño fuente → código 1–10
```
Correr en orden estricto (05A → 05B → 05C → 05D); cada uno espera el asset
de salida del anterior. Salidas finales:
`degradation_isolation_{100,500,1000}ha_col1_v2`.

### 06 — Vegetación secundaria (GEE)
```
06_secondaryVegetation_age.js
```
`asset` apunta a `DEFORESTATION/deforestation-secondary-vegetation-ft` y
`secondary_classes = [3, 5]`. Ese asset llega por ahora hasta 2024.

---

## Estructura de archivos

```
colombia-degradation/
  key.json                          ← service account (no commitear)
  tif/
    nativeMask-classification_YYYY.tif   ← descargados de GCS por 03A/04A
  results/
    03A/   fragment_id_YYYY.tif · fragment_area_YYYY.tif
    04A/   morphology_YYYY.tif
  logs/
    YYYY.log                        ← 03A (un archivo por año)
    YYYY_morphology_country.log     ← 04A (un archivo por año)
  manifests/                        ← JSONs de ingesta GEE (03B / 04B)
  grassdata/                        ← espacio temporal de GRASS (se borra solo)
```
