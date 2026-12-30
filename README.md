# WebGIS Polygon Studio (QGIS + qgis2web)

Aplikasi WebGIS interaktif hasil ekspor plugin **qgis2web** dari proyek **QGIS 3.42.3**, yang dilengkapi alat gambar/edit polygon (`leaflet-geoman`), input koordinat manual, editor atribut GIS, serta ekspor langsung ke **ESRI Shapefile (`.zip`)** dan **GeoJSON (`.geojson`)** yang siap dibuka kembali di QGIS.

## Struktur Folder

- `qgis_project/webgis_polygon.qgz` — File proyek QGIS (basemap Google Earth Hybrid, Google Earth Satelit, OpenStreetMap, dan layer `Area Polygon` default di Masamba, Kab. Luwu Utara).
- `qgis_project/area_polygon.shp` (+ `.shx`, `.dbf`, `.prj`, `.cpg`) — Layer Shapefile awal dari proyek QGIS.
- `index.html`, `css/`, `js/`, `data/`, `layers/`, `legend/`, `webfonts/` — Hasil ekspor **qgis2web** (Leaflet).
- `js/shapefile-writer.js` — Generator Shapefile `.zip` murni JavaScript (`.shp`, `.shx`, `.dbf`, `.prj` WGS 84, `.cpg` UTF-8).
- `custom_code/custom.css` & `custom_code/custom.js` — Panel Studio Polygon, alat gambar/edit, form atribut, import SHP/GeoJSON/KML, dan tombol download.
- `server.mjs` & `buka_webgis.bat` — Server lokal ringan untuk menjalankan WebGIS via `http://127.0.0.1:4173/`.

## Cara Menjalankan WebGIS

1. Klik ganda **`buka_webgis.bat`** (atau jalankan `node server.mjs` di folder `d:\Web\webgis-polygon`).
2. Buka browser ke `http://127.0.0.1:4173/`.
3. Gambar atau edit polygon di peta, isi atribut (`ID`, `Nama`, `Kategori`, `Keterangan`), lalu klik **Download Shapefile (.zip)**.
4. Untuk membuka hasil download di QGIS: **drag-and-drop file `.zip`** langsung ke kanvas QGIS (atau lewat **Layer > Add Layer > Add Vector Layer**).
