/**
 * Pure-JS ESRI Shapefile (.shp, .shx, .dbf, .prj, .cpg) & ZIP Generator
 * Kompatibel penuh dengan QGIS 3.x (GDAL/OGR /vsizip/), ArcGIS, dan OSS RBA.
 * Koordinat disimpan dalam WGS 84 (EPSG:4326) dengan encoding teks UTF-8.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ShapefileWriter = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var WGS84_PRJ =
    'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';

  var textEncoder = new TextEncoder();

  // Tabel lookup CRC-32 untuk arsip ZIP standar
  var CRC_TABLE = (function () {
    var table = new Uint32Array(256);
    for (var i = 0; i < 256; i++) {
      var c = i;
      for (var k = 0; k < 8; k++) {
        c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      table[i] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    var crc = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function sanitizeLayerName(name) {
    var cleaned = String(name || 'area_polygon')
      .trim()
      .replace(/\.zip$/i, '')
      .replace(/[^A-Za-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return cleaned || 'area_polygon';
  }

  /**
   * Menghitung signed shoelace twice-area:
   * Positif = Searah jarum jam (CW)  -> wajib untuk ring luar ESRI Shapefile
   * Negatif = Berlawanan arah jarum jam (CCW) -> wajib untuk hole ESRI Shapefile
   */
  function ringSignedDoubleArea(ring) {
    var sum = 0;
    for (var i = 0; i < ring.length - 1; i++) {
      var p1 = ring[i];
      var p2 = ring[i + 1];
      sum += (p2[0] - p1[0]) * (p2[1] + p1[1]);
    }
    return sum;
  }

  function normalizeRing(rawCoords, shouldBeClockwise) {
    if (!Array.isArray(rawCoords) || rawCoords.length < 3) return null;
    var ring = [];
    for (var i = 0; i < rawCoords.length; i++) {
      var pt = rawCoords[i];
      if (!Array.isArray(pt) || pt.length < 2) continue;
      var x = Number(pt[0]);
      var y = Number(pt[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (
        ring.length === 0 ||
        ring[ring.length - 1][0] !== x ||
        ring[ring.length - 1][1] !== y
      ) {
        ring.push([x, y]);
      }
    }
    if (ring.length < 3) return null;

    var first = ring[0];
    var last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      ring.push([first[0], first[1]]);
    }
    if (ring.length < 4) return null;

    var area = ringSignedDoubleArea(ring);
    if (shouldBeClockwise && area < 0) {
      ring.reverse();
    } else if (!shouldBeClockwise && area > 0) {
      ring.reverse();
    }
    return ring;
  }

  function extractPolygonRings(geometry) {
    if (!geometry || !geometry.type || !Array.isArray(geometry.coordinates)) {
      return [];
    }
    var rings = [];
    if (geometry.type === 'Polygon') {
      for (var r = 0; r < geometry.coordinates.length; r++) {
        var norm = normalizeRing(geometry.coordinates[r], r === 0);
        if (norm) rings.push(norm);
      }
    } else if (geometry.type === 'MultiPolygon') {
      for (var p = 0; p < geometry.coordinates.length; p++) {
        var poly = geometry.coordinates[p];
        if (!Array.isArray(poly)) continue;
        for (var k = 0; k < poly.length; k++) {
          var normMulti = normalizeRing(poly[k], k === 0);
          if (normMulti) rings.push(normMulti);
        }
      }
    }
    return rings;
  }

  function collectPolygonRecords(geojson) {
    var features = [];
    if (!geojson) return features;
    if (geojson.type === 'FeatureCollection' && Array.isArray(geojson.features)) {
      features = geojson.features;
    } else if (geojson.type === 'Feature') {
      features = [geojson];
    } else if (geojson.type === 'Polygon' || geojson.type === 'MultiPolygon') {
      features = [{ type: 'Feature', properties: {}, geometry: geojson }];
    }

    var records = [];
    for (var i = 0; i < features.length; i++) {
      var feat = features[i];
      if (!feat || !feat.geometry) continue;
      var rings = extractPolygonRings(feat.geometry);
      if (rings.length === 0) continue;

      var xmin = Infinity;
      var ymin = Infinity;
      var xmax = -Infinity;
      var ymax = -Infinity;
      var totalPoints = 0;

      for (var r = 0; r < rings.length; r++) {
        var ring = rings[r];
        totalPoints += ring.length;
        for (var j = 0; j < ring.length; j++) {
          var x = ring[j][0];
          var y = ring[j][1];
          if (x < xmin) xmin = x;
          if (y < ymin) ymin = y;
          if (x > xmax) xmax = x;
          if (y > ymax) ymax = y;
        }
      }

      records.push({
        rings: rings,
        totalPoints: totalPoints,
        bbox: [xmin, ymin, xmax, ymax],
        properties: feat.properties && typeof feat.properties === 'object' ? feat.properties : {},
      });
    }
    return records;
  }

  function truncateUtf8Bytes(str, maxBytes) {
    var s = String(str);
    var encoded = textEncoder.encode(s);
    if (encoded.length <= maxBytes) return encoded;
    // Potong per karakter agar tidak memutus sequence multi-byte UTF-8
    var out = '';
    var used = 0;
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      var code = s.charCodeAt(i);
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
        ch += s[i + 1];
        i++;
      }
      var chBytes = textEncoder.encode(ch);
      if (used + chBytes.length > maxBytes) break;
      out += ch;
      used += chBytes.length;
    }
    return textEncoder.encode(out);
  }

  function buildDbfFieldSchema(records) {
    var preferredOrder = [
      'id',
      'nama',
      'kategori',
      'keterangan',
      'luas_m2',
      'luas_ha',
      'dibuat',
    ];
    var keySet = {};
    var keys = [];

    for (var p = 0; p < preferredOrder.length; p++) {
      var pk = preferredOrder[p];
      keySet[pk] = true;
      keys.push(pk);
    }

    for (var i = 0; i < records.length; i++) {
      var props = records[i].properties;
      var propKeys = Object.keys(props);
      for (var j = 0; j < propKeys.length; j++) {
        var k = propKeys[j];
        if (!keySet[k]) {
          keySet[k] = true;
          keys.push(k);
        }
      }
    }

    var usedDbfNames = {};
    var fields = [];

    for (var idx = 0; idx < keys.length; idx++) {
      var rawKey = keys[idx];
      var cleanBase = rawKey.replace(/[^A-Za-z0-9_]/g, '_');
      if (!cleanBase || /^[0-9]/.test(cleanBase)) {
        cleanBase = 'F_' + cleanBase;
      }
      var dbfName = cleanBase.slice(0, 10);
      var suffix = 1;
      while (usedDbfNames[dbfName.toLowerCase()]) {
        var sfx = '_' + suffix;
        dbfName = cleanBase.slice(0, 10 - sfx.length) + sfx;
        suffix++;
      }
      usedDbfNames[dbfName.toLowerCase()] = true;

      var allNumeric = true;
      var hasAnyValue = false;
      var hasFloat = false;
      var maxTextBytes = 10;

      for (var r = 0; r < records.length; r++) {
        var val = records[r].properties[rawKey];
        if (val === null || val === undefined || val === '') continue;
        hasAnyValue = true;
        if (typeof val === 'number' && Number.isFinite(val)) {
          if (!Number.isInteger(val)) hasFloat = true;
        } else {
          allNumeric = false;
        }
        var byteLen = textEncoder.encode(String(val)).length;
        if (byteLen > maxTextBytes) maxTextBytes = byteLen;
      }

      if (rawKey === 'luas_m2') {
        fields.push({ key: rawKey, name: dbfName, type: 'N', length: 18, decimals: 2 });
      } else if (rawKey === 'luas_ha') {
        fields.push({ key: rawKey, name: dbfName, type: 'N', length: 18, decimals: 4 });
      } else if (hasAnyValue && allNumeric) {
        fields.push({
          key: rawKey,
          name: dbfName,
          type: 'N',
          length: 18,
          decimals: hasFloat ? 4 : 0,
        });
      } else {
        var len = Math.min(254, Math.max(16, maxTextBytes + 4));
        fields.push({ key: rawKey, name: dbfName, type: 'C', length: len, decimals: 0 });
      }
    }

    return fields;
  }

  function writeShpAndShx(records) {
    var globalXmin = records.length ? Infinity : 0;
    var globalYmin = records.length ? Infinity : 0;
    var globalXmax = records.length ? -Infinity : 0;
    var globalYmax = records.length ? -Infinity : 0;

    var totalShpBytes = 100;
    var recordMeta = [];

    for (var i = 0; i < records.length; i++) {
      var rec = records[i];
      if (rec.bbox[0] < globalXmin) globalXmin = rec.bbox[0];
      if (rec.bbox[1] < globalYmin) globalYmin = rec.bbox[1];
      if (rec.bbox[2] > globalXmax) globalXmax = rec.bbox[2];
      if (rec.bbox[3] > globalYmax) globalYmax = rec.bbox[3];

      var numParts = rec.rings.length;
      var numPoints = rec.totalPoints;
      var contentBytes = 44 + 4 * numParts + 16 * numPoints;
      recordMeta.push({
        offsetBytes: totalShpBytes,
        contentBytes: contentBytes,
      });
      totalShpBytes += 8 + contentBytes;
    }

    var shpBuffer = new ArrayBuffer(totalShpBytes);
    var shpView = new DataView(shpBuffer);

    var shxBytes = 100 + records.length * 8;
    var shxBuffer = new ArrayBuffer(shxBytes);
    var shxView = new DataView(shxBuffer);

    function writeHeader(view, fileBytes) {
      view.setInt32(0, 9994, false); // File code (BE)
      view.setInt32(24, fileBytes / 2, false); // File length in 16-bit words (BE)
      view.setInt32(28, 1000, true); // Version (LE)
      view.setInt32(32, 5, true); // Shape type: 5 = Polygon (LE)
      view.setFloat64(36, globalXmin, true);
      view.setFloat64(44, globalYmin, true);
      view.setFloat64(52, globalXmax, true);
      view.setFloat64(60, globalYmax, true);
      view.setFloat64(68, 0, true);
      view.setFloat64(76, 0, true);
      view.setFloat64(84, 0, true);
      view.setFloat64(92, 0, true);
    }

    writeHeader(shpView, totalShpBytes);
    writeHeader(shxView, shxBytes);

    for (var r = 0; r < records.length; r++) {
      var record = records[r];
      var meta = recordMeta[r];
      var off = meta.offsetBytes;

      // .shx entry
      shxView.setInt32(100 + r * 8, off / 2, false);
      shxView.setInt32(100 + r * 8 + 4, meta.contentBytes / 2, false);

      // .shp record header (BE)
      shpView.setInt32(off, r + 1, false);
      shpView.setInt32(off + 4, meta.contentBytes / 2, false);

      // .shp record content (LE)
      var c = off + 8;
      shpView.setInt32(c, 5, true); // Polygon
      shpView.setFloat64(c + 4, record.bbox[0], true);
      shpView.setFloat64(c + 12, record.bbox[1], true);
      shpView.setFloat64(c + 20, record.bbox[2], true);
      shpView.setFloat64(c + 28, record.bbox[3], true);
      shpView.setInt32(c + 36, record.rings.length, true); // NumParts
      shpView.setInt32(c + 40, record.totalPoints, true); // NumPoints

      var partsOffset = c + 44;
      var pointsOffset = partsOffset + record.rings.length * 4;
      var pointIndex = 0;

      for (var p = 0; p < record.rings.length; p++) {
        shpView.setInt32(partsOffset + p * 4, pointIndex, true);
        var ring = record.rings[p];
        for (var ptIdx = 0; ptIdx < ring.length; ptIdx++) {
          var pos = pointsOffset + pointIndex * 16;
          shpView.setFloat64(pos, ring[ptIdx][0], true);
          shpView.setFloat64(pos + 8, ring[ptIdx][1], true);
          pointIndex++;
        }
      }
    }

    return {
      shp: new Uint8Array(shpBuffer),
      shx: new Uint8Array(shxBuffer),
    };
  }

  function writeDbf(records, fields) {
    var headerSize = 32 + fields.length * 32 + 1;
    var recordSize = 1;
    for (var f = 0; f < fields.length; f++) {
      recordSize += fields[f].length;
    }

    var totalBytes = headerSize + records.length * recordSize + 1;
    var buf = new Uint8Array(totalBytes);
    var view = new DataView(buf.buffer);

    var now = new Date();
    buf[0] = 0x03; // dBASE III+
    buf[1] = now.getFullYear() - 1900;
    buf[2] = now.getMonth() + 1;
    buf[3] = now.getDate();
    view.setUint32(4, records.length, true);
    view.setUint16(8, headerSize, true);
    view.setUint16(10, recordSize, true);
    buf[29] = 0x00; // Encoding ditangani oleh file .cpg (UTF-8)

    // Tulis deskriptor tiap kolom (32 byte/kolom)
    for (var i = 0; i < fields.length; i++) {
      var fld = fields[i];
      var base = 32 + i * 32;
      var nameBytes = textEncoder.encode(fld.name);
      for (var nb = 0; nb < Math.min(10, nameBytes.length); nb++) {
        buf[base + nb] = nameBytes[nb];
      }
      buf[base + 11] = fld.type.charCodeAt(0);
      buf[base + 16] = fld.length;
      buf[base + 17] = fld.decimals;
    }
    buf[headerSize - 1] = 0x0d; // Header terminator

    // Tulis isi tiap baris data
    for (var r = 0; r < records.length; r++) {
      var rowOffset = headerSize + r * recordSize;
      buf[rowOffset] = 0x20; // Active record flag
      var cursor = rowOffset + 1;
      var props = records[r].properties;

      for (var c = 0; c < fields.length; c++) {
        var field = fields[c];
        // Isi dengan spasi ASCII (0x20) terlebih dahulu
        buf.fill(0x20, cursor, cursor + field.length);

        var rawVal = props[field.key];
        if (rawVal !== null && rawVal !== undefined && rawVal !== '') {
          if (field.type === 'N') {
            var num = Number(rawVal);
            if (Number.isFinite(num)) {
              var numStr = field.decimals > 0 ? num.toFixed(field.decimals) : String(Math.round(num));
              if (numStr.length > field.length) {
                numStr = num.toPrecision(Math.max(1, field.length - 6)).slice(0, field.length);
              }
              var numBytes = textEncoder.encode(numStr);
              var startPos = cursor + field.length - numBytes.length;
              buf.set(numBytes, startPos);
            }
          } else {
            var valBytes = truncateUtf8Bytes(String(rawVal), field.length);
            buf.set(valBytes, cursor);
          }
        }
        cursor += field.length;
      }
    }

    buf[totalBytes - 1] = 0x1a; // EOF marker
    return buf;
  }

  function toDosDateTime(date) {
    var d = date || new Date();
    var year = Math.max(1980, d.getFullYear());
    var dosTime =
      ((d.getHours() & 0x1f) << 11) |
      ((d.getMinutes() & 0x3f) << 5) |
      ((d.getSeconds() >> 1) & 0x1f);
    var dosDate =
      (((year - 1980) & 0x7f) << 9) |
      (((d.getMonth() + 1) & 0x0f) << 5) |
      (d.getDate() & 0x1f);
    return { dosTime: dosTime, dosDate: dosDate };
  }

  /**
   * Membangun arsip ZIP uncompressed (STORE) valid dari array { name, data: Uint8Array }.
   */
  function buildZipBytes(entries) {
    var now = toDosDateTime(new Date());
    var localChunks = [];
    var centralChunks = [];
    var offset = 0;

    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i];
      var nameBytes = textEncoder.encode(entry.name);
      var data = entry.data instanceof Uint8Array ? entry.data : textEncoder.encode(String(entry.data));
      var crc = crc32(data);

      // Local File Header (30 + filename)
      var lfh = new Uint8Array(30 + nameBytes.length);
      var lv = new DataView(lfh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true); // version needed
      lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
      lv.setUint16(8, 0, true); // STORE
      lv.setUint16(10, now.dosTime, true);
      lv.setUint16(12, now.dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lfh.set(nameBytes, 30);

      localChunks.push(lfh, data);

      // Central Directory Header (46 + filename)
      var cdh = new Uint8Array(46 + nameBytes.length);
      var cv = new DataView(cdh.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true); // version made by
      cv.setUint16(6, 20, true); // version needed
      cv.setUint16(8, 0x0800, true); // UTF-8
      cv.setUint16(10, 0, true); // STORE
      cv.setUint16(12, now.dosTime, true);
      cv.setUint16(14, now.dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      cdh.set(nameBytes, 46);

      centralChunks.push(cdh);
      offset += lfh.length + data.length;
    }

    var cdSize = 0;
    for (var j = 0; j < centralChunks.length; j++) {
      cdSize += centralChunks[j].length;
    }

    var eocd = new Uint8Array(22);
    var ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    var totalSize = offset + cdSize + eocd.length;
    var out = new Uint8Array(totalSize);
    var pos = 0;

    for (var a = 0; a < localChunks.length; a++) {
      out.set(localChunks[a], pos);
      pos += localChunks[a].length;
    }
    for (var b = 0; b < centralChunks.length; b++) {
      out.set(centralChunks[b], pos);
      pos += centralChunks[b].length;
    }
    out.set(eocd, pos);
    return out;
  }

  function buildShapefileParts(geojson, baseName) {
    var records = collectPolygonRecords(geojson);
    if (records.length === 0) {
      throw new Error('Tidak ada polygon valid untuk diekspor ke Shapefile.');
    }
    var safeName = sanitizeLayerName(baseName);
    var fields = buildDbfFieldSchema(records);
    var geom = writeShpAndShx(records);
    var dbf = writeDbf(records, fields);
    var prj = textEncoder.encode(WGS84_PRJ);
    var cpg = textEncoder.encode('UTF-8');

    return {
      baseName: safeName,
      featureCount: records.length,
      entries: [
        { name: safeName + '.shp', data: geom.shp },
        { name: safeName + '.shx', data: geom.shx },
        { name: safeName + '.dbf', data: dbf },
        { name: safeName + '.prj', data: prj },
        { name: safeName + '.cpg', data: cpg },
      ],
    };
  }

  function exportGeoJsonToShapefileZipBytes(geojson, baseName) {
    var parts = buildShapefileParts(geojson, baseName);
    return {
      fileName: parts.baseName + '.zip',
      featureCount: parts.featureCount,
      zipBytes: buildZipBytes(parts.entries),
    };
  }

  function exportGeoJsonToShapefileZipBlob(geojson, baseName) {
    var res = exportGeoJsonToShapefileZipBytes(geojson, baseName);
    return {
      fileName: res.fileName,
      featureCount: res.featureCount,
      blob: new Blob([res.zipBytes], { type: 'application/zip' }),
    };
  }

  return {
    WGS84_PRJ: WGS84_PRJ,
    sanitizeLayerName: sanitizeLayerName,
    ringSignedDoubleArea: ringSignedDoubleArea,
    buildShapefileParts: buildShapefileParts,
    buildZipBytes: buildZipBytes,
    exportGeoJsonToShapefileZipBytes: exportGeoJsonToShapefileZipBytes,
    exportGeoJsonToShapefileZipBlob: exportGeoJsonToShapefileZipBlob,
  };
});
