/* Studio Polygon & Shapefile Exporter untuk qgis2web */
(function () {
  'use strict';

  var STORAGE_KEY = 'webgis_polygon_studio_masamba_v2';
  var EARTH_RADIUS_M = 6371008.8; // IUGG mean Earth radius (dekat dengan ellipsoidal WGS84)

  function getPolygonLayer() {
    return window.layer_AreaPolygon_3 || window.layer_AreaPolygon_2 || null;
  }

  function getInitialPolygonGeoJson() {
    return window.json_AreaPolygon_3 || window.json_AreaPolygon_2 || null;
  }

  function getPolygonPaneName() {
    if (window.map && window.map.getPane('pane_AreaPolygon_3')) return 'pane_AreaPolygon_3';
    if (window.map && window.map.getPane('pane_AreaPolygon_2')) return 'pane_AreaPolygon_2';
    return 'overlayPane';
  }
  var KATEGORI_OPTIONS = [
    'Kawasan',
    'Lahan / Persil',
    'Bangunan',
    'Pertanian / Kebun',
    'Fasilitas Umum',
    'Ruang Terbuka Hijau',
    'Lainnya',
  ];

  var DEFAULT_STYLE = {
    color: '#0284c7',
    weight: 2.5,
    opacity: 1,
    fillColor: '#0ea5e9',
    fillOpacity: 0.32,
  };

  var SELECTED_STYLE = {
    color: '#047857',
    weight: 3.5,
    opacity: 1,
    fillColor: '#10b981',
    fillOpacity: 0.4,
  };

  var HOVER_STYLE = {
    color: '#d97706',
    weight: 3.5,
    opacity: 1,
    fillColor: '#f59e0b',
    fillOpacity: 0.42,
  };

  var state = {
    selectedUid: null,
    nextSeq: 1,
    snapping: true,
    toastTimer: null,
    layerCounter: 0,
  };

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toRad(deg) {
    return (deg * Math.PI) / 180;
  }

  function ringAreaSqM(coords) {
    if (!Array.isArray(coords) || coords.length < 3) return 0;
    var area = 0;
    for (var i = 0; i < coords.length - 1; i++) {
      var p1 = coords[i];
      var p2 = coords[i + 1];
      area += toRad(p2[0] - p1[0]) * (2 + Math.sin(toRad(p1[1])) + Math.sin(toRad(p2[1])));
    }
    var first = coords[0];
    var last = coords[coords.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      area +=
        toRad(first[0] - last[0]) *
        (2 + Math.sin(toRad(last[1])) + Math.sin(toRad(first[1])));
    }
    return Math.abs((area * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
  }

  function haversineDistM(p1, p2) {
    var dLat = toRad(p2[1] - p1[1]);
    var dLon = toRad(p2[0] - p1[0]);
    var lat1 = toRad(p1[1]);
    var lat2 = toRad(p2[1]);
    var a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function ringPerimeterM(coords) {
    if (!Array.isArray(coords) || coords.length < 2) return 0;
    var total = 0;
    for (var i = 0; i < coords.length - 1; i++) {
      total += haversineDistM(coords[i], coords[i + 1]);
    }
    var first = coords[0];
    var last = coords[coords.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      total += haversineDistM(last, first);
    }
    return total;
  }

  function measurePolygonCoords(rings) {
    if (!Array.isArray(rings) || rings.length === 0) {
      return { areaM2: 0, perimeterM: 0, vertices: 0 };
    }
    var area = ringAreaSqM(rings[0]);
    var perimeter = ringPerimeterM(rings[0]);
    var vertices = Math.max(0, rings[0].length - 1);
    for (var i = 1; i < rings.length; i++) {
      area -= ringAreaSqM(rings[i]);
      perimeter += ringPerimeterM(rings[i]);
      vertices += Math.max(0, rings[i].length - 1);
    }
    return {
      areaM2: Math.max(0, area),
      perimeterM: perimeter,
      vertices: vertices,
    };
  }

  function measureGeometry(geometry) {
    if (!geometry || !geometry.type) {
      return { areaM2: 0, areaHa: 0, perimeterM: 0, vertices: 0 };
    }
    var totalArea = 0;
    var totalPerim = 0;
    var totalVertices = 0;
    if (geometry.type === 'Polygon') {
      var m = measurePolygonCoords(geometry.coordinates);
      totalArea += m.areaM2;
      totalPerim += m.perimeterM;
      totalVertices += m.vertices;
    } else if (geometry.type === 'MultiPolygon') {
      var polys = geometry.coordinates || [];
      for (var i = 0; i < polys.length; i++) {
        var pm = measurePolygonCoords(polys[i]);
        totalArea += pm.areaM2;
        totalPerim += pm.perimeterM;
        totalVertices += pm.vertices;
      }
    }
    return {
      areaM2: Math.round(totalArea * 100) / 100,
      areaHa: Math.round((totalArea / 10000) * 10000) / 10000,
      perimeterM: Math.round(totalPerim * 100) / 100,
      vertices: totalVertices,
    };
  }

  function formatNumberID(num, decimals) {
    return (Number(num) || 0).toLocaleString('id-ID', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }

  function todayIso() {
    var d = new Date();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + day;
  }

  function showToast(message, type) {
    var el = document.getElementById('studio-toast');
    if (!el) return;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    el.className = type ? type : '';
    var icon =
      type === 'error'
        ? '<i class="fas fa-exclamation-circle"></i>'
        : '<i class="fas fa-check-circle"></i>';
    el.innerHTML = icon + '<span>' + escapeHtml(message) + '</span>';
    el.classList.add('show');
    state.toastTimer = setTimeout(function () {
      el.classList.remove('show');
    }, 3600);
  }

  function isAnyPmModeActive() {
    if (!window.map || !window.map.pm) return false;
    var pm = window.map.pm;
    return Boolean(
      pm.globalDrawModeEnabled() ||
        pm.globalEditModeEnabled() ||
        pm.globalDragModeEnabled() ||
        pm.globalCutModeEnabled() ||
        pm.globalRemovalModeEnabled()
    );
  }

  function disableAllPmModes() {
    if (!window.map || !window.map.pm) return;
    var pm = window.map.pm;
    if (pm.globalDrawModeEnabled()) pm.disableDraw();
    if (pm.globalEditModeEnabled()) pm.disableGlobalEditMode();
    if (pm.globalDragModeEnabled()) pm.disableGlobalDragMode();
    if (pm.globalCutModeEnabled()) pm.disableGlobalCutMode();
    if (pm.globalRemovalModeEnabled()) pm.disableGlobalRemovalMode();
  }

  function normalizePolygonFeature(rawFeature, forcedSeq) {
    if (!rawFeature || !rawFeature.geometry) return null;
    var geom = JSON.parse(JSON.stringify(rawFeature.geometry));
    if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates) && geom.coordinates.length === 1) {
      geom = { type: 'Polygon', coordinates: geom.coordinates[0] };
    }
    if (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon') return null;

    var metrics = measureGeometry(geom);
    var props = Object.assign({}, rawFeature.properties || {});
    var needsSeq = !props.id || !props.nama;
    var seq = forcedSeq || (needsSeq ? state.nextSeq++ : state.nextSeq);
    var padded = String(seq).padStart(3, '0');

    if (!props.id) props.id = 'POLY-' + padded;
    if (!props.nama) props.nama = 'Polygon ' + padded;
    if (!props.kategori) props.kategori = 'Kawasan';
    if (props.keterangan == null) props.keterangan = '';
    props.luas_m2 = metrics.areaM2;
    props.luas_ha = metrics.areaHa;
    if (!props.dibuat) props.dibuat = todayIso();

    return {
      type: 'Feature',
      properties: props,
      geometry: geom,
    };
  }

  function buildPopupHtml(props, metrics) {
    return (
      '<div style="min-width:210px;font-family:inherit">' +
      '<div style="font-weight:800;font-size:13px;color:#0f172a;margin-bottom:4px">' +
      escapeHtml(props.nama || props.id) +
      '</div>' +
      '<div style="display:inline-block;padding:2px 7px;border-radius:999px;background:#e0f2fe;color:#0369a1;font-size:10.5px;font-weight:700;margin-bottom:6px">' +
      escapeHtml(props.id) +
      ' • ' +
      escapeHtml(props.kategori || 'Kawasan') +
      '</div>' +
      '<table style="width:100%;font-size:11.5px;border-collapse:collapse">' +
      '<tr><th style="text-align:left;color:#64748b;padding:2px 6px 2px 0">Luas (m²)</th><td style="font-weight:700;color:#0f172a">' +
      formatNumberID(metrics.areaM2, 2) +
      ' m²</td></tr>' +
      '<tr><th style="text-align:left;color:#64748b;padding:2px 6px 2px 0">Luas (ha)</th><td style="font-weight:700;color:#0284c7">' +
      formatNumberID(metrics.areaHa, 4) +
      ' ha</td></tr>' +
      '<tr><th style="text-align:left;color:#64748b;padding:2px 6px 2px 0">Keliling</th><td>' +
      formatNumberID(metrics.perimeterM, 1) +
      ' m</td></tr>' +
      '<tr><th style="text-align:left;color:#64748b;padding:2px 6px 2px 0">Dibuat</th><td>' +
      escapeHtml(props.dibuat || '-') +
      '</td></tr>' +
      (props.keterangan
        ? '<tr><th style="text-align:left;color:#64748b;padding:2px 6px 2px 0">Ket.</th><td>' +
          escapeHtml(props.keterangan) +
          '</td></tr>'
        : '') +
      '</table>' +
      '</div>'
    );
  }

  function getManagedLayers() {
    var result = [];
    var polyLayer = getPolygonLayer();
    if (!polyLayer) return result;
    polyLayer.eachLayer(function (lyr) {
      if (typeof lyr.toGeoJSON === 'function') {
        result.push(lyr);
      }
    });
    return result;
  }

  function findLayerByUid(uid) {
    var found = null;
    var polyLayer = getPolygonLayer();
    if (!polyLayer) return null;
    polyLayer.eachLayer(function (lyr) {
      if (lyr._studioUid === uid) found = lyr;
    });
    return found;
  }

  function updateLayerMetricsAndPopup(layer) {
    if (!layer || typeof layer.toGeoJSON !== 'function') return;
    var gj = layer.toGeoJSON();
    var metrics = measureGeometry(gj.geometry);
    if (!layer.feature) layer.feature = { type: 'Feature', properties: {}, geometry: gj.geometry };
    layer.feature.geometry = gj.geometry;
    layer.feature.properties = layer.feature.properties || {};
    layer.feature.properties.luas_m2 = metrics.areaM2;
    layer.feature.properties.luas_ha = metrics.areaHa;
    layer._studioMetrics = metrics;

    var html = buildPopupHtml(layer.feature.properties, metrics);
    if (layer.getPopup()) {
      layer.setPopupContent(html);
    } else {
      layer.bindPopup(html, { maxHeight: 320 });
    }
  }

  function applyLayerStyle(layer) {
    if (!layer || typeof layer.setStyle !== 'function') return;
    if (layer._studioUid && layer._studioUid === state.selectedUid) {
      layer.setStyle(SELECTED_STYLE);
    } else {
      layer.setStyle(DEFAULT_STYLE);
    }
  }

  function refreshAllStyles() {
    getManagedLayers().forEach(applyLayerStyle);
  }

  function attachLayerBehaviors(layer) {
    if (layer._studioBound) return;
    layer._studioBound = true;
    if (!layer._studioUid) {
      state.layerCounter += 1;
      layer._studioUid = 'uid_' + Date.now() + '_' + state.layerCounter;
    }

    updateLayerMetricsAndPopup(layer);
    applyLayerStyle(layer);

    layer.on('mouseover', function () {
      if (isAnyPmModeActive()) return;
      if (layer._studioUid !== state.selectedUid && typeof layer.setStyle === 'function') {
        layer.setStyle(HOVER_STYLE);
      }
    });

    layer.on('mouseout', function () {
      applyLayerStyle(layer);
    });

    layer.on('click', function () {
      if (isAnyPmModeActive()) {
        layer.closePopup();
        return;
      }
      selectLayer(layer._studioUid, false);
    });

    var syncTimeout = null;
    function scheduleGeometrySync() {
      if (syncTimeout) clearTimeout(syncTimeout);
      syncTimeout = setTimeout(function () {
        updateLayerMetricsAndPopup(layer);
        saveToStorage();
        renderStudioUI();
      }, 60);
    }

    layer.on('pm:edit', scheduleGeometrySync);
    layer.on('pm:dragend', scheduleGeometrySync);
    layer.on('pm:markerdragend', scheduleGeometrySync);
    layer.on('pm:vertexadded', scheduleGeometrySync);
    layer.on('pm:vertexremoved', scheduleGeometrySync);
  }

  function addFeatureToMap(rawFeature, options) {
    options = options || {};
    var normalized = normalizePolygonFeature(rawFeature);
    if (!normalized) return null;

    var createdLayer = null;
    var polyLayer = getPolygonLayer();
    if (!polyLayer) return null;
    var tempGroup = L.geoJSON(normalized, {
      pane: getPolygonPaneName(),
      style: DEFAULT_STYLE,
    });

    tempGroup.eachLayer(function (lyr) {
      lyr.feature = normalized;
      polyLayer.addLayer(lyr);
      attachLayerBehaviors(lyr);
      createdLayer = lyr;
    });

    if (createdLayer && options.select) {
      state.selectedUid = createdLayer._studioUid;
      refreshAllStyles();
    }
    return createdLayer;
  }

  function selectLayer(uid, zoomTo) {
    state.selectedUid = state.selectedUid === uid && !zoomTo ? null : uid;
    if (zoomTo) state.selectedUid = uid;
    refreshAllStyles();

    var lyr = findLayerByUid(state.selectedUid);
    if (lyr && zoomTo && window.map) {
      var bounds = lyr.getBounds();
      if (bounds && bounds.isValid()) {
        window.map.fitBounds(bounds, { padding: [48, 48], maxZoom: 18 });
      }
      if (!isAnyPmModeActive()) {
        lyr.openPopup();
      }
    }
    renderStudioUI();
  }

  function buildFeatureCollection(layersList) {
    var list = layersList || getManagedLayers();
    var features = [];
    list.forEach(function (lyr) {
      updateLayerMetricsAndPopup(lyr);
      var gj = lyr.toGeoJSON();
      if (gj && gj.geometry && (gj.geometry.type === 'Polygon' || gj.geometry.type === 'MultiPolygon')) {
        features.push({
          type: 'Feature',
          properties: Object.assign({}, (lyr.feature && lyr.feature.properties) || {}),
          geometry: gj.geometry,
        });
      }
    });
    return {
      type: 'FeatureCollection',
      name: getExportBaseName(),
      crs: {
        type: 'name',
        properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' },
      },
      features: features,
    };
  }

  function saveToStorage() {
    try {
      var fc = buildFeatureCollection();
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          nextSeq: state.nextSeq,
          featureCollection: fc,
        })
      );
    } catch (e) {
      // Abaikan jika localStorage penuh/dibatasi
    }
  }

  function extractMaxPolySeq(fc) {
    var maxSeq = 0;
    if (!fc || !Array.isArray(fc.features)) return 1;
    fc.features.forEach(function (f) {
      var idStr = String((f && f.properties && f.properties.id) || '');
      var match = idStr.match(/(\d+)$/);
      if (match) {
        var n = parseInt(match[1], 10);
        if (n > maxSeq) maxSeq = n;
      }
    });
    return maxSeq + 1;
  }

  function loadInitialFeatures() {
    var polyLayer = getPolygonLayer();
    if (!polyLayer) return;
    polyLayer.clearLayers();

    var loadedFromStorage = false;
    try {
      var saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        var parsed = JSON.parse(saved);
        if (parsed && parsed.featureCollection && Array.isArray(parsed.featureCollection.features)) {
          state.nextSeq = Math.max(1, parsed.nextSeq || extractMaxPolySeq(parsed.featureCollection));
          parsed.featureCollection.features.forEach(function (f) {
            addFeatureToMap(f);
          });
          loadedFromStorage = true;
        }
      }
    } catch (e) {
      loadedFromStorage = false;
    }

    var qgisData = getInitialPolygonGeoJson();
    if (!loadedFromStorage && qgisData) {
      state.nextSeq = extractMaxPolySeq(qgisData);
      (qgisData.features || []).forEach(function (f) {
        addFeatureToMap(f);
      });
    }

    var layers = getManagedLayers();
    if (layers.length > 0) {
      state.selectedUid = layers[0]._studioUid;
      refreshAllStyles();
    }
  }

  function resetToQgisData() {
    var polyLayer = getPolygonLayer();
    if (!polyLayer) return;
    polyLayer.clearLayers();
    state.selectedUid = null;
    var qgisData = getInitialPolygonGeoJson();
    if (qgisData) {
      state.nextSeq = extractMaxPolySeq(qgisData);
      (qgisData.features || []).forEach(function (f) {
        addFeatureToMap(f);
      });
    }
    var layers = getManagedLayers();
    if (layers.length > 0) {
      state.selectedUid = layers[0]._studioUid;
      refreshAllStyles();
      var b = polyLayer.getBounds();
      if (b && b.isValid()) {
        window.map.fitBounds(b, { padding: [48, 48], maxZoom: 18 });
      }
    }
    saveToStorage();
    renderStudioUI();
    showToast('Data dikembalikan ke layer awal proyek QGIS.', 'success');
  }

  function clearAllPolygons() {
    var polyLayer = getPolygonLayer();
    if (!polyLayer) return;
    disableAllPmModes();
    polyLayer.clearLayers();
    state.selectedUid = null;
    state.nextSeq = 1;
    saveToStorage();
    renderStudioUI();
    showToast('Semua polygon telah dihapus dari peta.', 'success');
  }

  function getExportBaseName() {
    var input = document.getElementById('studio-export-filename');
    var raw = input ? input.value : 'area_polygon';
    if (window.ShapefileWriter) {
      return window.ShapefileWriter.sanitizeLayerName(raw);
    }
    return String(raw || 'area_polygon').trim() || 'area_polygon';
  }

  function triggerBlobDownload(blob, fileName) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 200);
  }

  function downloadShapefileZip(singleUid) {
    try {
      var targetLayers = singleUid ? [findLayerByUid(singleUid)].filter(Boolean) : getManagedLayers();
      if (targetLayers.length === 0) {
        showToast('Gambar minimal 1 polygon terlebih dahulu sebelum mengunduh.', 'error');
        return;
      }

      var baseName = getExportBaseName();
      if (singleUid && targetLayers[0] && targetLayers[0].feature && targetLayers[0].feature.properties) {
        var singleProps = targetLayers[0].feature.properties;
        baseName = window.ShapefileWriter.sanitizeLayerName(singleProps.id || singleProps.nama || baseName);
      }

      var fc = buildFeatureCollection(targetLayers);
      var result = window.ShapefileWriter.exportGeoJsonToShapefileZipBlob(fc, baseName);
      triggerBlobDownload(result.blob, result.fileName);
      showToast(
        'Berhasil mengunduh ' +
          result.fileName +
          ' (' +
          result.featureCount +
          ' polygon) — siap dibuka di QGIS!',
        'success'
      );
    } catch (err) {
      showToast(err && err.message ? err.message : 'Gagal membuat file Shapefile.', 'error');
    }
  }

  function downloadGeoJson() {
    var layers = getManagedLayers();
    if (layers.length === 0) {
      showToast('Belum ada polygon untuk diunduh.', 'error');
      return;
    }
    var baseName = getExportBaseName();
    var fc = buildFeatureCollection(layers);
    var blob = new Blob([JSON.stringify(fc, null, 2)], {
      type: 'application/geo+json;charset=utf-8',
    });
    triggerBlobDownload(blob, baseName + '.geojson');
    showToast('Berhasil mengunduh ' + baseName + '.geojson', 'success');
  }

  function parseKmlPolygons(xmlText) {
    var parser = new DOMParser();
    var doc = parser.parseFromString(xmlText, 'text/xml');
    var placemarks = doc.querySelectorAll('Placemark');
    var features = [];

    function parseRingText(txt) {
      var pts = String(txt || '')
        .trim()
        .split(/\s+/)
        .map(function (token) {
          var parts = token.split(',');
          if (parts.length < 2) return null;
          var lng = parseFloat(parts[0]);
          var lat = parseFloat(parts[1]);
          return Number.isFinite(lng) && Number.isFinite(lat) ? [lng, lat] : null;
        })
        .filter(Boolean);
      return pts.length >= 3 ? pts : null;
    }

    placemarks.forEach(function (pm) {
      var nameEl = pm.querySelector('name');
      var descEl = pm.querySelector('description');
      var polys = pm.querySelectorAll('Polygon');
      polys.forEach(function (polyEl) {
        var rings = [];
        var outer = polyEl.querySelector('outerBoundaryIs coordinates');
        if (outer) {
          var outerRing = parseRingText(outer.textContent);
          if (outerRing) rings.push(outerRing);
        }
        polyEl.querySelectorAll('innerBoundaryIs coordinates').forEach(function (inner) {
          var hole = parseRingText(inner.textContent);
          if (hole) rings.push(hole);
        });
        if (rings.length > 0) {
          features.push({
            type: 'Feature',
            properties: {
              nama: nameEl ? nameEl.textContent.trim() : '',
              keterangan: descEl ? descEl.textContent.trim() : '',
            },
            geometry: { type: 'Polygon', coordinates: rings },
          });
        }
      });
    });

    return { type: 'FeatureCollection', features: features };
  }

  function extractPolygonFeaturesFromAnyGeoJson(input) {
    var features = [];
    if (!input) return features;
    if (Array.isArray(input)) {
      input.forEach(function (item) {
        features = features.concat(extractPolygonFeaturesFromAnyGeoJson(item));
      });
      return features;
    }
    if (input.type === 'FeatureCollection' && Array.isArray(input.features)) {
      input.features.forEach(function (f) {
        if (f && f.geometry && (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon')) {
          features.push(f);
        }
      });
    } else if (input.type === 'Feature' && input.geometry) {
      if (input.geometry.type === 'Polygon' || input.geometry.type === 'MultiPolygon') {
        features.push(input);
      }
    } else if (input.type === 'Polygon' || input.type === 'MultiPolygon') {
      features.push({ type: 'Feature', properties: {}, geometry: input });
    }
    return features;
  }

  function handleImportFile(file) {
    if (!file) return;
    var nameLower = file.name.toLowerCase();

    function appendImportedFeatures(rawList) {
      if (!rawList.length) {
        showToast('Tidak ditemukan geometri Polygon/MultiPolygon pada file tersebut.', 'error');
        return;
      }
      var added = 0;
      var lastLayer = null;
      rawList.forEach(function (feat) {
        var lyr = addFeatureToMap(feat);
        if (lyr) {
          added += 1;
          lastLayer = lyr;
        }
      });
      if (added > 0) {
        if (lastLayer) state.selectedUid = lastLayer._studioUid;
        refreshAllStyles();
        saveToStorage();
        renderStudioUI();
        var polyLayer = getPolygonLayer();
        var b = polyLayer ? polyLayer.getBounds() : null;
        if (b && b.isValid()) {
          window.map.fitBounds(b, { padding: [48, 48], maxZoom: 18 });
        }
        showToast('Berhasil mengimpor ' + added + ' polygon dari ' + file.name, 'success');
      }
    }

    if (nameLower.endsWith('.zip')) {
      if (typeof window.shp !== 'function') {
        showToast('Pembaca Shapefile (.zip) belum termuat.', 'error');
        return;
      }
      var readerZip = new FileReader();
      readerZip.onload = function (ev) {
        window
          .shp(ev.target.result)
          .then(function (geojson) {
            appendImportedFeatures(extractPolygonFeaturesFromAnyGeoJson(geojson));
          })
          .catch(function (err) {
            showToast(
              'Gagal membaca Shapefile .zip: ' + (err && err.message ? err.message : 'format tidak valid'),
              'error'
            );
          });
      };
      readerZip.readAsArrayBuffer(file);
      return;
    }

    var readerText = new FileReader();
    readerText.onload = function (ev) {
      try {
        var text = String(ev.target.result || '');
        var parsed = nameLower.endsWith('.kml') ? parseKmlPolygons(text) : JSON.parse(text);
        appendImportedFeatures(extractPolygonFeaturesFromAnyGeoJson(parsed));
      } catch (err) {
        showToast('Gagal memproses file: pastikan format GeoJSON atau KML valid.', 'error');
      }
    };
    readerText.readAsText(file);
  }

  function createPolygonFromManualCoordinates() {
    var textarea = document.getElementById('studio-coord-textarea');
    var formatSelect = document.getElementById('studio-coord-order');
    var nameInput = document.getElementById('studio-coord-name');
    if (!textarea) return;

    var order = formatSelect ? formatSelect.value : 'latlng';
    var lines = textarea.value
      .split(/\r?\n/)
      .map(function (l) {
        return l.trim();
      })
      .filter(Boolean);

    var ring = [];
    for (var i = 0; i < lines.length; i++) {
      var parts = lines[i].split(/[\s,;|\t]+/).filter(Boolean);
      if (parts.length < 2) {
        showToast('Baris ke-' + (i + 1) + ' tidak valid. Gunakan format: lat, lng', 'error');
        return;
      }
      var a = parseFloat(parts[0]);
      var b = parseFloat(parts[1]);
      if (!Number.isFinite(a) || !Number.isFinite(b)) {
        showToast('Angka koordinat tidak valid pada baris ke-' + (i + 1), 'error');
        return;
      }
      var lng = order === 'latlng' ? b : a;
      var lat = order === 'latlng' ? a : b;
      if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        showToast('Koordinat di luar jangkauan WGS84 pada baris ke-' + (i + 1), 'error');
        return;
      }
      ring.push([lng, lat]);
    }

    if (ring.length < 3) {
      showToast('Minimal dibutuhkan 3 titik koordinat untuk membentuk polygon.', 'error');
      return;
    }

    var first = ring[0];
    var last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      ring.push([first[0], first[1]]);
    }

    var lyr = addFeatureToMap(
      {
        type: 'Feature',
        properties: {
          nama: nameInput && nameInput.value.trim() ? nameInput.value.trim() : '',
          kategori: 'Lahan / Persil',
          keterangan: 'Dibuat melalui input koordinat manual',
        },
        geometry: { type: 'Polygon', coordinates: [ring] },
      },
      { select: true }
    );

    if (lyr) {
      saveToStorage();
      renderStudioUI();
      var b = lyr.getBounds();
      if (b && b.isValid()) window.map.fitBounds(b, { padding: [48, 48], maxZoom: 18 });
      closeCoordModal();
      showToast('Polygon berhasil dibuat dari ' + (ring.length - 1) + ' titik koordinat.', 'success');
    }
  }

  function closeCoordModal() {
    var modal = document.getElementById('studio-coord-modal');
    if (modal) modal.classList.remove('open');
  }

  function openCoordModal() {
    var modal = document.getElementById('studio-coord-modal');
    if (modal) modal.classList.add('open');
  }

  function updateModeBannerAndButtons() {
    if (!window.map || !window.map.pm) return;
    var pm = window.map.pm;
    var activeShape = pm.globalDrawModeEnabled() ? pm.Draw.getActiveShape() : null;
    var isDrawPoly = activeShape === 'Polygon';
    var isDrawRect = activeShape === 'Rectangle';
    var isEdit = pm.globalEditModeEnabled();
    var isDrag = pm.globalDragModeEnabled();
    var isCut = pm.globalCutModeEnabled();
    var isRemove = pm.globalRemovalModeEnabled();

    var mapBtn = {
      'tool-draw-poly': isDrawPoly,
      'tool-draw-rect': isDrawRect,
      'tool-edit': isEdit,
      'tool-drag': isDrag,
      'tool-cut': isCut,
      'tool-remove': isRemove,
    };

    Object.keys(mapBtn).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.classList.toggle('active', Boolean(mapBtn[id]));
    });

    var banner = document.getElementById('studio-mode-banner');
    var msgEl = document.getElementById('studio-mode-msg');
    var finishBtn = document.getElementById('studio-mode-finish');
    if (!banner || !msgEl) return;

    var msg = '';
    var showFinish = true;
    if (isDrawPoly) {
      msg =
        'Mode Gambar Polygon: Klik titik batas di peta, lalu klik titik pertama / klik ganda / tekan "Selesai".';
    } else if (isDrawRect) {
      msg = 'Mode Persegi: Klik di peta, geser, lalu klik lagi untuk membentuk kotak polygon.';
      showFinish = false;
    } else if (isEdit) {
      msg = 'Mode Edit Titik: Geser titik putih, klik titik transparan untuk menambah sudut, atau klik kanan untuk menghapus titik.';
    } else if (isDrag) {
      msg = 'Mode Geser: Tarik polygon pada peta ke posisi baru.';
    } else if (isCut) {
      msg = 'Mode Potong Lubang: Gambar area di dalam polygon yang ingin dilubangi.';
      showFinish = false;
    } else if (isRemove) {
      msg = 'Mode Hapus: Klik langsung polygon pada peta untuk menghapusnya.';
    }

    if (msg) {
      msgEl.textContent = msg;
      banner.classList.add('visible');
      if (finishBtn) finishBtn.style.display = showFinish ? 'inline-block' : 'none';
    } else {
      banner.classList.remove('visible');
    }
  }

  function renderStudioUI() {
    var layers = getManagedLayers();
    var totalAreaM2 = 0;
    layers.forEach(function (lyr) {
      var m = lyr._studioMetrics || measureGeometry(lyr.toGeoJSON().geometry);
      totalAreaM2 += m.areaM2;
    });
    var totalAreaHa = totalAreaM2 / 10000;

    var countEl = document.getElementById('studio-stat-count');
    var m2El = document.getElementById('studio-stat-m2');
    var haEl = document.getElementById('studio-stat-ha');
    var badgeEl = document.getElementById('studio-toggle-badge');
    var dlZipBtn = document.getElementById('studio-download-shp-btn');
    var dlGeoBtn = document.getElementById('studio-download-geojson-btn');

    if (countEl) countEl.textContent = String(layers.length);
    if (m2El) m2El.textContent = formatNumberID(totalAreaM2, 0) + ' m²';
    if (haEl) haEl.textContent = formatNumberID(totalAreaHa, 3) + ' ha';
    if (badgeEl) badgeEl.textContent = String(layers.length);
    if (dlZipBtn) dlZipBtn.disabled = layers.length === 0;
    if (dlGeoBtn) dlGeoBtn.disabled = layers.length === 0;

    var listEl = document.getElementById('studio-feature-list');
    if (!listEl) return;

    if (layers.length === 0) {
      listEl.innerHTML =
        '<div class="studio-empty-state">' +
        '<i class="fas fa-map" style="font-size:20px;color:#0284c7;margin-bottom:6px;display:block"></i>' +
        'Belum ada polygon di peta.<br>Klik <strong>Polygon</strong> di atas atau <strong>Input Koordinat</strong> untuk mulai membuat file Shapefile (.zip).' +
        '</div>';
      return;
    }

    var html = '';
    layers.forEach(function (lyr) {
      var props = (lyr.feature && lyr.feature.properties) || {};
      var metrics = lyr._studioMetrics || measureGeometry(lyr.toGeoJSON().geometry);
      var uid = lyr._studioUid;
      var isSelected = uid === state.selectedUid;

      var kategoriOpts = KATEGORI_OPTIONS.map(function (opt) {
        var sel = props.kategori === opt ? ' selected' : '';
        return '<option value="' + escapeHtml(opt) + '"' + sel + '>' + escapeHtml(opt) + '</option>';
      }).join('');
      if (props.kategori && KATEGORI_OPTIONS.indexOf(props.kategori) === -1) {
        kategoriOpts =
          '<option value="' +
          escapeHtml(props.kategori) +
          '" selected>' +
          escapeHtml(props.kategori) +
          '</option>' +
          kategoriOpts;
      }

      html +=
        '<div class="studio-feature-card' +
        (isSelected ? ' selected' : '') +
        '" data-uid="' +
        escapeHtml(uid) +
        '">' +
        '<div class="studio-feature-head" data-action="select" data-uid="' +
        escapeHtml(uid) +
        '">' +
        '<div class="studio-feature-info">' +
        '<div class="studio-feature-name">' +
        escapeHtml(props.nama || props.id || 'Polygon') +
        '</div>' +
        '<div class="studio-feature-meta">' +
        '<span class="studio-badge-cat">' +
        escapeHtml(props.id || '-') +
        '</span>' +
        '<span>' +
        formatNumberID(metrics.areaM2, 2) +
        ' m² (' +
        formatNumberID(metrics.areaHa, 4) +
        ' ha)</span>' +
        '</div>' +
        '</div>' +
        '<div class="studio-feature-quick">' +
        '<button type="button" class="studio-icon-btn" title="Zoom ke polygon" data-action="zoom" data-uid="' +
        escapeHtml(uid) +
        '"><i class="fas fa-crosshairs"></i></button>' +
        '<button type="button" class="studio-icon-btn del" title="Hapus polygon" data-action="delete" data-uid="' +
        escapeHtml(uid) +
        '"><i class="fas fa-trash-alt"></i></button>' +
        '</div>' +
        '</div>';

      if (isSelected) {
        html +=
          '<div class="studio-feature-editor">' +
          '<div class="studio-field-row">' +
          '<div class="studio-field">' +
          '<label>ID Fitur</label>' +
          '<input type="text" maxlength="20" data-prop="id" data-uid="' +
          escapeHtml(uid) +
          '" value="' +
          escapeHtml(props.id || '') +
          '" />' +
          '</div>' +
          '<div class="studio-field">' +
          '<label>Kategori</label>' +
          '<select data-prop="kategori" data-uid="' +
          escapeHtml(uid) +
          '">' +
          kategoriOpts +
          '</select>' +
          '</div>' +
          '</div>' +
          '<div class="studio-field">' +
          '<label>Nama Area / Persil</label>' +
          '<input type="text" maxlength="100" data-prop="nama" data-uid="' +
          escapeHtml(uid) +
          '" value="' +
          escapeHtml(props.nama || '') +
          '" />' +
          '</div>' +
          '<div class="studio-field">' +
          '<label>Keterangan (Atribut DBF)</label>' +
          '<textarea rows="2" maxlength="254" data-prop="keterangan" data-uid="' +
          escapeHtml(uid) +
          '">' +
          escapeHtml(props.keterangan || '') +
          '</textarea>' +
          '</div>' +
          '<div class="studio-geom-metrics">' +
          '<div>Luas: <strong>' +
          formatNumberID(metrics.areaM2, 2) +
          ' m²</strong></div>' +
          '<div>Hektare: <strong>' +
          formatNumberID(metrics.areaHa, 4) +
          ' ha</strong></div>' +
          '<div>Keliling: <strong>' +
          formatNumberID(metrics.perimeterM, 1) +
          ' m</strong></div>' +
          '<div>Titik Sudut: <strong>' +
          metrics.vertices +
          ' vertex</strong></div>' +
          '</div>' +
          '<div class="studio-editor-footer">' +
          '<button type="button" data-action="edit-single" data-uid="' +
          escapeHtml(uid) +
          '"><i class="fas fa-edit"></i> Edit Titik</button>' +
          '<button type="button" class="primary-dl" data-action="download-single" data-uid="' +
          escapeHtml(uid) +
          '"><i class="fas fa-file-archive"></i> Unduh .zip Ini</button>' +
          '</div>' +
          '</div>';
      }

      html += '</div>';
    });

    listEl.innerHTML = html;
  }

  function injectStudioDOM() {
    // Tambahkan badge QGIS pada title kontrol qgis2web
    var titleEl = document.querySelector('.leaflet-top.leaflet-left .info h2');
    if (titleEl && !titleEl.querySelector('.studio-qgis-badge')) {
      titleEl.innerHTML =
        'WebGIS Polygon Studio <span class="studio-qgis-badge">QGIS + qgis2web</span>';
    }

    var SVG_POLYGON =
      '<svg class="studio-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 4 19 6 21 15 11 20 3 13 6 4" fill="currentColor" fill-opacity="0.16"/><circle cx="6" cy="4" r="1.6" fill="currentColor"/><circle cx="19" cy="6" r="1.6" fill="currentColor"/><circle cx="21" cy="15" r="1.6" fill="currentColor"/><circle cx="11" cy="20" r="1.6" fill="currentColor"/><circle cx="3" cy="13" r="1.6" fill="currentColor"/></svg>';
    var SVG_RECT =
      '<svg class="studio-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="16" height="14" rx="1.5" fill="currentColor" fill-opacity="0.16"/><circle cx="4" cy="5" r="1.5" fill="currentColor"/><circle cx="20" cy="5" r="1.5" fill="currentColor"/><circle cx="20" cy="19" r="1.5" fill="currentColor"/><circle cx="4" cy="19" r="1.5" fill="currentColor"/></svg>';
    var SVG_LAYERS =
      '<svg class="studio-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 12 12 17 22 12"/><polyline points="2 17 12 22 22 17"/></svg>';

    var toggleBtn = document.createElement('button');
    toggleBtn.id = 'studio-toggle-btn';
    toggleBtn.type = 'button';
    toggleBtn.innerHTML =
      SVG_POLYGON +
      '<span>Panel Polygon</span><span id="studio-toggle-badge" style="background:#0284c7;color:#fff;padding:1px 7px;border-radius:999px;font-size:11px">0</span>';
    document.body.appendChild(toggleBtn);

    var panel = document.createElement('aside');
    panel.id = 'polygon-studio-panel';
    panel.innerHTML =
      '<div class="studio-header">' +
      '  <div class="studio-header-title">' +
      '    <div class="studio-header-icon">' + SVG_LAYERS + '</div>' +
      '    <div>' +
      '      <h1>Polygon &amp; Shapefile Studio</h1>' +
      '      <p>Basis proyek QGIS • Ekspor .zip siap QGIS</p>' +
      '    </div>' +
      '  </div>' +
      '  <button type="button" class="studio-close-btn" id="studio-close-btn" title="Tutup panel">' +
      '    <i class="fas fa-times"></i>' +
      '  </button>' +
      '</div>' +
      '<div class="studio-body">' +
      '  <section class="studio-section">' +
      '    <div class="studio-section-header">' +
      '      <h2 class="studio-section-title"><i class="fas fa-wrench"></i> Alat Gambar &amp; Edit</h2>' +
      '    </div>' +
      '    <div class="studio-tool-grid">' +
      '      <button type="button" class="studio-tool-btn" id="tool-draw-poly">' + SVG_POLYGON + '<span>Polygon</span></button>' +
      '      <button type="button" class="studio-tool-btn" id="tool-draw-rect">' + SVG_RECT + '<span>Persegi</span></button>' +
      '      <button type="button" class="studio-tool-btn" id="tool-edit"><i class="fas fa-edit"></i><span>Edit Titik</span></button>' +
      '      <button type="button" class="studio-tool-btn" id="tool-drag"><i class="fas fa-arrows-alt"></i><span>Geser</span></button>' +
      '      <button type="button" class="studio-tool-btn" id="tool-cut"><i class="fas fa-cut"></i><span>Lubangi</span></button>' +
      '      <button type="button" class="studio-tool-btn danger-tool" id="tool-remove"><i class="fas fa-eraser"></i><span>Hapus</span></button>' +
      '    </div>' +
      '    <div class="studio-tool-options">' +
      '      <label class="studio-checkbox-label">' +
      '        <input type="checkbox" id="studio-snap-toggle" checked />' +
      '        <span>Snapping batas</span>' +
      '      </label>' +
      '      <button type="button" class="studio-mini-link-btn" id="studio-open-coord-btn">' +
      '        <i class="fas fa-map-pin"></i> Input Koordinat' +
      '      </button>' +
      '    </div>' +
      '    <div id="studio-mode-banner">' +
      '      <div id="studio-mode-msg"></div>' +
      '      <div class="studio-mode-actions">' +
      '        <button type="button" class="studio-btn-finish" id="studio-mode-finish">Selesai</button>' +
      '        <button type="button" class="studio-btn-cancel" id="studio-mode-cancel">Batal / Keluar Mode</button>' +
      '      </div>' +
      '    </div>' +
      '  </section>' +
      '  <section class="studio-section">' +
      '    <div class="studio-section-header">' +
      '      <h2 class="studio-section-title"><i class="fas fa-file-archive"></i> Download File Polygon</h2>' +
      '    </div>' +
      '    <div class="studio-stats-grid">' +
      '      <div class="studio-stat-box"><div class="studio-stat-label">Polygon</div><div class="studio-stat-value" id="studio-stat-count">0</div></div>' +
      '      <div class="studio-stat-box"><div class="studio-stat-label">Total m²</div><div class="studio-stat-value" id="studio-stat-m2">0 m²</div></div>' +
      '      <div class="studio-stat-box"><div class="studio-stat-label">Total ha</div><div class="studio-stat-value" id="studio-stat-ha">0 ha</div></div>' +
      '    </div>' +
      '    <div class="studio-input-group">' +
      '      <label for="studio-export-filename">Nama File Output (Shapefile)</label>' +
      '      <div class="studio-filename-wrap">' +
      '        <input type="text" id="studio-export-filename" value="area_polygon" placeholder="area_polygon" />' +
      '        <span class="studio-filename-ext">.zip</span>' +
      '      </div>' +
      '    </div>' +
      '    <button type="button" class="studio-primary-download-btn" id="studio-download-shp-btn">' +
      '      <i class="fas fa-download"></i> Download Shapefile (.zip)' +
      '    </button>' +
      '    <p class="studio-export-note">Paket lengkap: .shp, .shx, .dbf, .prj (WGS 84), .cpg (UTF-8)</p>' +
      '    <div class="studio-secondary-actions">' +
      '      <button type="button" class="studio-sec-btn" id="studio-download-geojson-btn"><i class="fas fa-code"></i> GeoJSON</button>' +
      '      <button type="button" class="studio-sec-btn" id="studio-import-btn"><i class="fas fa-upload"></i> Import SHP/JSON</button>' +
      '    </div>' +
      '    <input type="file" id="studio-import-input" accept=".zip,.geojson,.json,.kml" style="display:none" />' +
      '  </section>' +
      '  <section class="studio-section">' +
      '    <div class="studio-section-header">' +
      '      <h2 class="studio-section-title"><i class="fas fa-list-ul"></i> Daftar Polygon &amp; Atribut</h2>' +
      '    </div>' +
      '    <div class="studio-feature-list" id="studio-feature-list"></div>' +
      '    <div class="studio-list-footer">' +
      '      <button type="button" id="studio-reset-qgis-btn"><i class="fas fa-undo"></i> Reset Data QGIS</button>' +
      '      <button type="button" class="danger-outline" id="studio-clear-all-btn"><i class="fas fa-trash"></i> Bersihkan Semua</button>' +
      '    </div>' +
      '  </section>' +
      '</div>';
    document.body.appendChild(panel);

    var coordBar = document.createElement('div');
    coordBar.id = 'studio-coord-bar';
    coordBar.textContent = 'EPSG:4326 • Arahkan kursor ke peta';
    document.body.appendChild(coordBar);

    var toast = document.createElement('div');
    toast.id = 'studio-toast';
    document.body.appendChild(toast);

    var modal = document.createElement('div');
    modal.id = 'studio-coord-modal';
    modal.innerHTML =
      '<div class="studio-modal-card">' +
      '  <div class="studio-modal-head">' +
      '    <h3>Buat Polygon dari Daftar Koordinat</h3>' +
      '    <button type="button" class="studio-icon-btn" id="studio-modal-close"><i class="fas fa-times"></i></button>' +
      '  </div>' +
      '  <div class="studio-modal-body">' +
      '    <p>Tempel daftar koordinat titik sudut polygon (minimal 3 baris, satu titik per baris, dipisah koma atau spasi).</p>' +
      '    <div class="studio-field-row">' +
      '      <div class="studio-field">' +
      '        <label>Nama Area</label>' +
      '        <input type="text" id="studio-coord-name" placeholder="Contoh: Persil A1" />' +
      '      </div>' +
      '      <div class="studio-field">' +
      '        <label>Urutan Koordinat</label>' +
      '        <select id="studio-coord-order">' +
      '          <option value="latlng">Lat, Lng (Google Maps / GPS)</option>' +
      '          <option value="lnglat">Lng, Lat (GIS / GeoJSON)</option>' +
      '        </select>' +
      '      </div>' +
      '    </div>' +
      '    <textarea id="studio-coord-textarea" placeholder="-2.5487, 120.3447&#10;-2.5487, 120.3475&#10;-2.5511, 120.3475&#10;-2.5511, 120.3447"></textarea>' +
      '  </div>' +
      '  <div class="studio-modal-actions">' +
      '    <button type="button" id="studio-modal-cancel">Batal</button>' +
      '    <button type="button" class="primary" id="studio-modal-submit">Buat Polygon</button>' +
      '  </div>' +
      '</div>';
    document.body.appendChild(modal);

    if (window.innerWidth >= 900) {
      document.body.classList.add('studio-panel-open');
    }
  }

  function configureGeoman() {
    var map = window.map;
    if (!map || !map.pm) return;

    map.pm.setLang('id', {
      tooltips: {
        firstVertex: 'Klik pada peta untuk menempatkan titik awal polygon',
        continueLine: 'Klik untuk menambah titik sudut berikutnya',
        finishPoly: 'Klik titik pertama atau klik ganda untuk menutup polygon',
        finishRect: 'Klik di peta untuk menyelesaikan persegi',
      },
      actions: {
        finish: 'Selesai',
        cancel: 'Batal',
        removeLastVertex: 'Hapus Titik Terakhir',
      },
      buttonTitles: {
        drawPolyButton: 'Gambar Polygon',
        drawRectButton: 'Gambar Persegi',
        editButton: 'Edit Titik Polygon',
        dragButton: 'Geser Polygon',
        cutButton: 'Potong Lubang Polygon',
        deleteButton: 'Hapus Polygon',
      },
    });

    map.pm.setGlobalOptions({
      layerGroup: getPolygonLayer(),
      snappable: true,
      snapDistance: 15,
      allowSelfIntersection: false,
      panes: {
        layerPane: getPolygonPaneName(),
        vertexPane: 'markerPane',
        markerPane: 'markerPane',
      },
      pathOptions: DEFAULT_STYLE,
      templineStyle: { color: '#0284c7', weight: 2.5 },
      hintlineStyle: { color: '#0284c7', dashArray: [5, 5], weight: 2 },
    });

    map.pm.addControls({
      position: 'bottomleft',
      drawMarker: false,
      drawCircleMarker: false,
      drawPolyline: false,
      drawRectangle: true,
      drawPolygon: true,
      drawCircle: false,
      drawText: false,
      editMode: true,
      dragMode: true,
      cutPolygon: true,
      removalMode: true,
      rotateMode: false,
    });

    map.on('pm:create', function (e) {
      var layer = e.layer;
      if (!layer) return;
      if (e.shape === 'Polygon' || e.shape === 'Rectangle') {
        var rawGj = layer.toGeoJSON();
        var norm = normalizePolygonFeature(rawGj);
        if (!norm) return;
        layer.feature = norm;
        var polyLayer = getPolygonLayer();
        if (polyLayer && !polyLayer.hasLayer(layer)) {
          polyLayer.addLayer(layer);
        }
        attachLayerBehaviors(layer);
        state.selectedUid = layer._studioUid;
        refreshAllStyles();
        saveToStorage();
        renderStudioUI();
        showToast('Polygon ' + norm.properties.id + ' berhasil dibuat.', 'success');
      }
    });

    map.on('pm:cut', function (e) {
      var polyLayer = getPolygonLayer();
      if (e.originalLayer && polyLayer && polyLayer.hasLayer(e.originalLayer)) {
        polyLayer.removeLayer(e.originalLayer);
      }
      if (e.layer) {
        var prevProps =
          (e.originalLayer && e.originalLayer.feature && e.originalLayer.feature.properties) || {};
        var gj = e.layer.toGeoJSON();
        e.layer.feature = {
          type: 'Feature',
          properties: Object.assign({}, prevProps),
          geometry: gj.geometry,
        };
        if (polyLayer && !polyLayer.hasLayer(e.layer)) {
          polyLayer.addLayer(e.layer);
        }
        attachLayerBehaviors(e.layer);
        state.selectedUid = e.layer._studioUid;
      }
      refreshAllStyles();
      saveToStorage();
      renderStudioUI();
      showToast('Lubang polygon berhasil dipotong.', 'success');
    });

    map.on('pm:remove', function (e) {
      var polyLayer = getPolygonLayer();
      if (e.layer && polyLayer && polyLayer.hasLayer(e.layer)) {
        polyLayer.removeLayer(e.layer);
      }
      if (e.layer && state.selectedUid === e.layer._studioUid) {
        state.selectedUid = null;
      }
      saveToStorage();
      renderStudioUI();
    });

    [
      'pm:globaldrawmodetoggled',
      'pm:globaleditmodetoggled',
      'pm:globaldragmodetoggled',
      'pm:globalcutmodetoggled',
      'pm:globalremovalmodetoggled',
    ].forEach(function (evtName) {
      map.on(evtName, function () {
        if (isAnyPmModeActive()) {
          map.closePopup();
        }
        updateModeBannerAndButtons();
      });
    });

    map.on('popupopen', function (e) {
      if (isAnyPmModeActive()) {
        map.closePopup(e.popup);
      }
    });

    map.on('mousemove', function (e) {
      var bar = document.getElementById('studio-coord-bar');
      if (bar && e.latlng) {
        bar.textContent =
          'EPSG:4326 • Lat: ' +
          e.latlng.lat.toFixed(6) +
          ', Lng: ' +
          e.latlng.lng.toFixed(6) +
          ' • Zoom: ' +
          map.getZoom();
      }
    });

    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') {
        closeCoordModal();
        if (isAnyPmModeActive()) {
          disableAllPmModes();
          updateModeBannerAndButtons();
        }
      }
    });
  }

  function bindDOMEvents() {
    var map = window.map;

    document.getElementById('studio-toggle-btn').addEventListener('click', function () {
      document.body.classList.add('studio-panel-open');
      setTimeout(function () {
        map.invalidateSize();
      }, 260);
    });

    document.getElementById('studio-close-btn').addEventListener('click', function () {
      document.body.classList.remove('studio-panel-open');
      setTimeout(function () {
        map.invalidateSize();
      }, 260);
    });

    document.getElementById('tool-draw-poly').addEventListener('click', function () {
      var active = map.pm.globalDrawModeEnabled() && map.pm.Draw.getActiveShape() === 'Polygon';
      disableAllPmModes();
      if (!active) map.pm.enableDraw('Polygon');
      updateModeBannerAndButtons();
    });

    document.getElementById('tool-draw-rect').addEventListener('click', function () {
      var active = map.pm.globalDrawModeEnabled() && map.pm.Draw.getActiveShape() === 'Rectangle';
      disableAllPmModes();
      if (!active) map.pm.enableDraw('Rectangle');
      updateModeBannerAndButtons();
    });

    document.getElementById('tool-edit').addEventListener('click', function () {
      var active = map.pm.globalEditModeEnabled();
      disableAllPmModes();
      if (!active) map.pm.toggleGlobalEditMode();
      updateModeBannerAndButtons();
    });

    document.getElementById('tool-drag').addEventListener('click', function () {
      var active = map.pm.globalDragModeEnabled();
      disableAllPmModes();
      if (!active) map.pm.toggleGlobalDragMode();
      updateModeBannerAndButtons();
    });

    document.getElementById('tool-cut').addEventListener('click', function () {
      var active = map.pm.globalCutModeEnabled();
      disableAllPmModes();
      if (!active) map.pm.toggleGlobalCutMode();
      updateModeBannerAndButtons();
    });

    document.getElementById('tool-remove').addEventListener('click', function () {
      var active = map.pm.globalRemovalModeEnabled();
      disableAllPmModes();
      if (!active) map.pm.toggleGlobalRemovalMode();
      updateModeBannerAndButtons();
    });

    document.getElementById('studio-snap-toggle').addEventListener('change', function (e) {
      state.snapping = e.target.checked;
      map.pm.setGlobalOptions({ snappable: state.snapping });
    });

    document.getElementById('studio-mode-finish').addEventListener('click', function () {
      if (map.pm.globalDrawModeEnabled() && map.pm.Draw.Polygon && map.pm.Draw.Polygon.enabled()) {
        map.pm.Draw.Polygon._finishShape();
      } else {
        disableAllPmModes();
      }
      updateModeBannerAndButtons();
    });

    document.getElementById('studio-mode-cancel').addEventListener('click', function () {
      disableAllPmModes();
      updateModeBannerAndButtons();
    });

    document.getElementById('studio-download-shp-btn').addEventListener('click', function () {
      downloadShapefileZip(null);
    });

    document.getElementById('studio-download-geojson-btn').addEventListener('click', function () {
      downloadGeoJson();
    });

    var fileInput = document.getElementById('studio-import-input');
    document.getElementById('studio-import-btn').addEventListener('click', function () {
      fileInput.value = '';
      fileInput.click();
    });
    fileInput.addEventListener('change', function (e) {
      if (e.target.files && e.target.files[0]) {
        handleImportFile(e.target.files[0]);
      }
    });

    document.getElementById('studio-reset-qgis-btn').addEventListener('click', resetToQgisData);
    document.getElementById('studio-clear-all-btn').addEventListener('click', clearAllPolygons);

    document.getElementById('studio-open-coord-btn').addEventListener('click', openCoordModal);
    document.getElementById('studio-modal-close').addEventListener('click', closeCoordModal);
    document.getElementById('studio-modal-cancel').addEventListener('click', closeCoordModal);
    document.getElementById('studio-modal-submit').addEventListener('click', createPolygonFromManualCoordinates);

    var listEl = document.getElementById('studio-feature-list');
    listEl.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-action]');
      if (!btn) return;
      var action = btn.getAttribute('data-action');
      var uid = btn.getAttribute('data-uid');
      if (!uid) return;

      if (action === 'select') {
        e.stopPropagation();
        selectLayer(uid, false);
      } else if (action === 'zoom') {
        e.stopPropagation();
        selectLayer(uid, true);
      } else if (action === 'delete') {
        e.stopPropagation();
        var lyr = findLayerByUid(uid);
        var polyLayer = getPolygonLayer();
        if (lyr && polyLayer) {
          polyLayer.removeLayer(lyr);
          if (state.selectedUid === uid) state.selectedUid = null;
          saveToStorage();
          renderStudioUI();
          showToast('Polygon dihapus.', 'success');
        }
      } else if (action === 'edit-single') {
        e.stopPropagation();
        var target = findLayerByUid(uid);
        if (target) {
          disableAllPmModes();
          map.pm.toggleGlobalEditMode();
          var b = target.getBounds();
          if (b && b.isValid()) map.fitBounds(b, { padding: [48, 48], maxZoom: 18 });
          updateModeBannerAndButtons();
        }
      } else if (action === 'download-single') {
        e.stopPropagation();
        downloadShapefileZip(uid);
      }
    });

    listEl.addEventListener('input', function (e) {
      var field = e.target.closest('[data-prop]');
      if (!field) return;
      var uid = field.getAttribute('data-uid');
      var prop = field.getAttribute('data-prop');
      var lyr = findLayerByUid(uid);
      if (!lyr || !lyr.feature) return;

      lyr.feature.properties[prop] = field.value;
      updateLayerMetricsAndPopup(lyr);
      saveToStorage();

      // Perbarui label ringkas kartu tanpa me-render ulang input agar fokus ketikan tidak hilang
      var card = listEl.querySelector('.studio-feature-card[data-uid="' + uid + '"]');
      if (card) {
        var nameNode = card.querySelector('.studio-feature-name');
        var idNode = card.querySelector('.studio-badge-cat');
        if (nameNode) nameNode.textContent = lyr.feature.properties.nama || lyr.feature.properties.id || 'Polygon';
        if (idNode) idNode.textContent = lyr.feature.properties.id || '-';
      }
    });

    listEl.addEventListener('change', function (e) {
      var field = e.target.closest('select[data-prop]');
      if (!field) return;
      var uid = field.getAttribute('data-uid');
      var prop = field.getAttribute('data-prop');
      var lyr = findLayerByUid(uid);
      if (!lyr || !lyr.feature) return;
      lyr.feature.properties[prop] = field.value;
      updateLayerMetricsAndPopup(lyr);
      saveToStorage();
    });
  }

  function initStudio() {
    if (!window.map || !getPolygonLayer()) return;
    injectStudioDOM();
    configureGeoman();
    loadInitialFeatures();
    bindDOMEvents();
    renderStudioUI();
    updateModeBannerAndButtons();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initStudio);
  } else {
    initStudio();
  }
})();
