# MapBiomas Colombia — Degradation Module
**Degradation Collection 1 · LULC Collection 4 · Years 1985–2025**

*[Versión en español](README.es.md)*

| | |
|---|---|
| **GEE Project** | `mapbiomas-colombia` |
| **GCS Bucket** | `gs://mbcolombia-degradacion/AUXILIARES/DEGRADACION/COL_3/` |
| **GEE Assets Root** | `projects/mapbiomas-colombia/assets/DEGRADACION/COLECCION1/BETA/` |
| **Input LULC** | `projects/mapbiomas-colombia/assets/LULC/COLECCION4/INTEGRACION/COLOMBIA-1` |

This README explains **how to run each script** in the module.

---

## Flow

```mermaid
flowchart TD
    LULC["MapBiomas Col4 (LULC)"]

    LULC --> S01["01 · Edge Effect"]
    LULC --> S02["02 · Native Mask"]
    LULC --> S06["06 · Secondary Veg."]

    S02 --> S03["03 · Patch ID & Size"]
    S02 --> S04["04 · Morphology"]
    S02 --> S05["05 · Isolation"]
```

---

## Two execution environments

| Environment | Scripts | How to run |
|---|---|---|
| **GEE Code Editor** (`.js`) | `01A, 01B, 02A, 02B, 03C, 04C, 05A–05D, 06` | Paste the file contents into [code.earthengine.google.com](https://code.earthengine.google.com/), adjust the parameters at the top of the script, click **Run**, and for exports go to the **Tasks** tab and run each generated `Export.image.toAsset(...)` |
| **R + GRASS GIS** (`.R`) | `03A, 03B, 04A, 04B` | `Rscript <script>.R [years]` from the `colombia-degradation/` folder (or *Source* in RStudio) |

### Requirements for the R scripts

- R with the packages `rgrass`, `terra`, `sf`, `googleCloudStorageR`, `rgee` and `jsonlite`.
- GRASS GIS 8.x available in the `PATH` (`grass --config path` must work). Used by 03A and 04A.
- `earthengine` CLI (`pip install earthengine-api`). Used by 03B and 04B.
- A service account key saved as `colombia-degradation/key.json` (do not commit). The account needs **Storage Object Admin** on the bucket and **Earth Engine Resource Writer** plus **Service Usage Consumer** on `mapbiomas-colombia`.

All commands below are run from inside the `colombia-degradation/` folder.

---

## How to run each step

### 01 — Edge effect (GEE)
```
01A_fragmentation_edgeArea_v1.js / _v2.js   → edit params (region, years) → Run → Tasks
01B_fragmentation_edgeAge_v1.js / _v2.js    → edit params (region, years) → Run → Tasks
```
Output (v2): `01_edge_area/EDGE-AREA-RRRR-YYYY-V`, `01_edge_age/EDGE-AGE-RRRR-YYYY-V`

### 02 — Native mask (GEE)
```
02A_utils_nativeMask.js       → Run → Tasks (generates BETA/nativeMask_col1_v1)
02B_utils_exportToBucket.js   → set exportTarget ('gcs'/'drive') → Run → Tasks
```
`02C_utils_mosaicTIFF.ipynb` and `02D_utils_ingestTIFF.R` are not needed
for Colombia: 02B already exports one TIF per year, and 03A reads them
directly from GCS.

### 03 — Patch ID & Size (R + GEE)

**03A — one or several years:**
```bash
Rscript 03A_fragmentation_id_size.R 1985
Rscript 03A_fragmentation_id_size.R 1985 1986 1987
```

**03A — in parallel** (GNU parallel, one process per year):
```bash
parallel -j 4 Rscript 03A_fragmentation_id_size.R ::: $(seq 1985 2025)
```

**03B — upload to GEE** (edit `years_list` / `upload_outputs` in the script first):
```bash
Rscript 03B_uploadToGEE.R
```

```
03C_patchID_patchSize_formatAsset.js   → GEE Code Editor → Run → Tasks
```
Output: `results/03A/fragment_id_YYYY.tif` + `fragment_area_YYYY.tif` (local
and GCS `results_03A/`); GEE `03_patch-id_col4/`, `03_patch-size_col4/`, and
after 03C: `degradation_patch_id_col1_v2` / `degradation_patch_size_col1_v2`.

### 04 — Morphology / MSPA (R + GEE)

**04A — GRASS, whole country, one year at a time:**
```bash
Rscript 04A_fragmentation_morphology.R 1985
Rscript 04A_fragmentation_morphology.R 1985 1986 1987
```
Each year imports the full national raster into GRASS and uses a lot of
disk (`grassdata/`). Run a single year first and check how much space it
needs before launching several.

**04B — upload to GEE:**
```bash
Rscript 04B_morphology_uploadToGEE.R
Rscript 04B_morphology_uploadToGEE.R 1985 1986
```

```
04C_morphology_formatAsset.js   → GEE Code Editor → Run → Tasks
```
Output: `results/04A/morphology_YYYY.tif` (pixel values 0–6 — MSPA classes,
see the header of `04A_fragmentation_morphology.R` for the meaning of each
one); GEE `04_morphology_col4/` and, after 04C, `degradation_morphology_col1_v2`.

### 05 — Isolation (GEE)
```
05A_fragmentation_isolation_stepA.js   → reprojects the native mask to 100 m
05B_fragmentation_isolation_stepB.js   → connectedPixelCount() = patch size
05C_fragmentation_isolation_stepC.js   → Euclidean distance to source blocks
05D_fragmentation_isolation_stepD_v2.js → combines size + distance + source size → code 1–10
```
Run in strict order (05A → 05B → 05C → 05D); each one waits for the
output asset of the previous one. Final outputs:
`degradation_isolation_{100,500,1000}ha_col1_v2`.

### 06 — Secondary vegetation (GEE)
```
06_secondaryVegetation_age.js
```
`asset` points to `DEFORESTATION/deforestation-secondary-vegetation-ft` and
`secondary_classes = [3, 5]`. That asset currently ends in 2024.

---

## File structure

```
colombia-degradation/
  key.json                          ← service account (do not commit)
  tif/
    nativeMask-classification_YYYY.tif   ← downloaded from GCS by 03A/04A
  results/
    03A/   fragment_id_YYYY.tif · fragment_area_YYYY.tif
    04A/   morphology_YYYY.tif
  logs/
    YYYY.log                        ← 03A (one file per year)
    YYYY_morphology_country.log     ← 04A (one file per year)
  manifests/                        ← GEE ingestion JSONs (03B / 04B)
  grassdata/                        ← GRASS scratch space (deleted automatically)
```
