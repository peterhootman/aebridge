// aeb-export.jsx (fixture): a compact full exporter for the fake AE's tests (ECMAScript 3, ARCHITECTURE 11.1).
// It walks every comp carrying the aeb comp marker and the precomps they reference, reads each layer's identity,
// flags and whole property tree by matchName with an explicit stack (no recursion), reads keyframes with their
// raw eases, tangents and flags into the ae block, and writes the ExportDoc through the folder channel as
// EVIDENCE/export-<nn>.aep. It is the test bundle's stand-in for runtime/dist/aeb-export.jsx, not a replacement.
#include "aeb-export.config.jsx"
#include "lib/tiny-json.jsx"
#include "lib/tiny-evidence.jsx"
(function () {
  var here = new File($.fileName).parent;
  var evidence = new Folder(here.absoluteURI + '/EVIDENCE');
  var cfg = (typeof AEB_EXPORT === 'object' && AEB_EXPORT !== null) ? AEB_EXPORT : { 'full': true, 'scope': 'full', 'channel': 'folders' };
  var PVT = ['NO_VALUE', 'NoValue', 'ThreeD_SPATIAL', 'ThreeDSpatial', 'ThreeD', 'ThreeD', 'TwoD_SPATIAL', 'TwoDSpatial', 'TwoD', 'TwoD',
    'OneD', 'OneD', 'COLOR', 'Color', 'CUSTOM_VALUE', 'Custom', 'MARKER', 'Custom', 'LAYER_INDEX', 'LayerIndex', 'MASK_INDEX', 'MaskIndex',
    'SHAPE', 'Shape', 'TEXT_DOCUMENT', 'TextDocument'];
  var TOKEN = /^aeb:(fig|cl|ae):/;
  var i;

  function typeName(pvt) {
    var n;
    for (n = 0; n < PVT.length; n += 2) {
      if (PropertyValueType[PVT[n]] === pvt) {
        return PVT[n + 1];
      }
    }
    return 'Custom';
  }
  function enumKey(table, v) {
    var k;
    for (k in table) {
      if (table.hasOwnProperty(k) && table[k] === v) {
        return k;
      }
    }
    return String(v);
  }
  function ulid() {
    var A = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    var t = new Date().getTime();
    var s = '';
    var n;
    for (n = 0; n < 10; n++) {
      s = A.charAt(t % 32) + s;
      t = Math.floor(t / 32);
    }
    for (n = 0; n < 16; n++) {
      s += A.charAt(Math.floor(Math.random() * 32));
    }
    return s;
  }
  function lines(s) {
    return String(s).split(/\r\n|\r|\n/);
  }
  function eases(list) {
    var out = [];
    var n;
    for (n = 0; n < list.length; n++) {
      out.push({ 'speed': list[n].speed, 'influence': list[n].influence });
    }
    return out;
  }
  function textValue(d) {
    var o = {
      'text': d.text, 'font': d.font, 'fontSize': d.fontSize, 'fillColor': d.fillColor, 'strokeColor': d.strokeColor,
      'strokeWidth': d.strokeWidth, 'applyFill': d.applyFill, 'applyStroke': d.applyStroke,
      'justification': enumKey(ParagraphJustification, d.justification), 'tracking': d.tracking, 'leading': d.leading,
      'autoLeading': d.autoLeading, 'boxText': d.boxText
    };
    if (d.boxText) {
      o.boxTextSize = d.boxTextSize;
      o.boxTextPos = d.boxTextPos;
      if (typeof d.boxFirstBaselineAlignmentMinimum !== 'undefined') {
        o.boxFirstBaselineAlignmentMinimum = d.boxFirstBaselineAlignmentMinimum;
      }
    }
    return o;
  }
  function markerValue(m) {
    return { 'comment': m.comment, 'duration': m.duration, 'label': m.label, 'protectedRegion': m.protectedRegion, 'params': m.getParameters() };
  }
  function value(pvt, v) {
    if (pvt === PropertyValueType.SHAPE) {
      return { 'v': v.vertices, 'i': v.inTangents, 'o': v.outTangents, 'closed': v.closed };
    }
    if (pvt === PropertyValueType.TEXT_DOCUMENT) {
      return textValue(v);
    }
    if (pvt === PropertyValueType.MARKER) {
      return markerValue(v);
    }
    return v;
  }
  function raw(p) {
    var pvt = p.propertyValueType;
    var o = { 'mn': p.matchName, 'type': typeName(pvt) };
    var k, key, spatial;
    if (pvt === PropertyValueType.NO_VALUE) {
      return o;
    }
    if (p.numKeys > 0) {
      spatial = p.isSpatial;
      o.keys = [];
      for (k = 1; k <= p.numKeys; k++) {
        key = { 't': p.keyTime(k), 'v': value(pvt, p.keyValue(k)) };
        if (pvt !== PropertyValueType.MARKER) {
          key.ae = {
            'interpIn': enumKey(KeyframeInterpolationType, p.keyInInterpolationType(k)),
            'interpOut': enumKey(KeyframeInterpolationType, p.keyOutInterpolationType(k)),
            'easeIn': eases(p.keyInTemporalEase(k)),
            'easeOut': eases(p.keyOutTemporalEase(k)),
            'temporalContinuous': p.keyTemporalContinuous(k),
            'temporalAutoBezier': p.keyTemporalAutoBezier(k)
          };
          if (spatial) {
            key.ae.tanIn = p.keyInSpatialTangent(k);
            key.ae.tanOut = p.keyOutSpatialTangent(k);
            key.ae.roving = p.keyRoving(k);
            key.ae.spatialContinuous = p.keySpatialContinuous(k);
            key.ae.spatialAutoBezier = p.keySpatialAutoBezier(k);
          }
        }
        o.keys.push(key);
      }
    } else if (pvt !== PropertyValueType.MARKER) {
      o.value = value(pvt, p.value);
    }
    if (p.canSetExpression && p.expressionEnabled) {
      o.expression = p.expression;
    }
    return o;
  }
  // the whole tree under a layer, iteratively (6.2: no runtime routine may recurse)
  function walk(layer) {
    var out = { 'mn': layer.matchName, 'name': layer.name, 'enabled': layer.enabled, 'children': [] };
    var stack = [{ 'g': layer, 'o': out }];
    var top, n, p, child;
    while (stack.length > 0) {
      top = stack.pop();
      for (n = 1; n <= top.g.numProperties; n++) {
        p = top.g.property(n);
        if (p.propertyType === PropertyType.PROPERTY) {
          top.o.children.push(raw(p));
        } else {
          child = { 'mn': p.matchName, 'name': p.name, 'enabled': p.enabled, 'children': [] };
          top.o.children.push(child);
          stack.push({ 'g': p, 'o': child });
        }
      }
    }
    return out;
  }
  function tokenOf(layer) {
    var first = lines(layer.comment)[0];
    if (TOKEN.test(first)) {
      return first;
    }
    var t = 'aeb:ae:' + ulid();
    layer.comment = layer.comment === '' ? t : t + '\r' + layer.comment;
    return t;
  }
  function aebMarker(prop) {
    var k;
    for (k = 1; k <= prop.numKeys; k++) {
      if (prop.keyTime(k) === 0 && prop.keyValue(k).comment === 'aeb') {
        return prop.keyValue(k);
      }
    }
    return null;
  }
  function exportLayer(layer, tokens) {
    var cl = lines(layer.comment);
    var isAV = layer instanceof AVLayer;
    var flags = {
      'enabled': layer.enabled, 'shy': layer.shy, 'guide': isAV ? layer.guideLayer : false, 'locked': layer.locked, 'solo': layer.solo,
      'label': layer.label, 'blend': isAV ? enumKey(BlendingMode, layer.blendingMode) : 'NORMAL',
      'parent': layer.parent ? tokens[layer.parent.index] : null, 'matte': null,
      'inPoint': layer.inPoint, 'outPoint': layer.outPoint, 'startTime': layer.startTime, 'stretch': layer.stretch,
      'collapse': isAV ? layer.collapseTransformation : false, 'motionBlur': isAV ? layer.motionBlur : false,
      'dimensionsSeparated': layer.property('ADBE Transform Group').property('ADBE Position').dimensionsSeparated
    };
    if (isAV && layer.hasTrackMatte && layer.trackMatteLayer) {
      flags.matte = { 'source': tokens[layer.trackMatteLayer.index], 'type': enumKey(TrackMatteType, layer.trackMatteType) };
    }
    cl.shift();
    return {
      'identity': { 'token': tokens[layer.index], 'layerId': layer.id, 'name': layer.name, 'comment': cl.join('\r') },
      'flags': flags,
      'props': walk(layer)
    };
  }

  var comps = [];
  var queue = [];
  var seen = {};
  var buildId = null;
  var item, mv;
  for (i = 1; i <= app.project.numItems; i++) {
    item = app.project.item(i);
    if (item instanceof CompItem) {
      mv = aebMarker(item.markerProperty);
      if (mv) {
        queue.push(item);
        seen[item.id] = true;
        if (buildId === null && mv.getParameters().buildId) {
          buildId = mv.getParameters().buildId;
        }
      }
    }
  }
  while (queue.length > 0) {
    var comp = queue.shift();
    var tokens = {};
    var n, layer, markers = [], mk;
    for (n = 1; n <= comp.numLayers; n++) {
      tokens[n] = tokenOf(comp.layer(n));
      layer = comp.layer(n);
      if (layer instanceof AVLayer && layer.source instanceof CompItem && !seen[layer.source.id]) {
        seen[layer.source.id] = true;
        queue.push(layer.source);
      }
    }
    for (n = 1; n <= comp.markerProperty.numKeys; n++) {
      mk = comp.markerProperty.keyValue(n);
      markers.push({ 't': comp.markerProperty.keyTime(n), 'comment': mk.comment, 'duration': mk.duration, 'label': mk.label, 'params': mk.getParameters(), 'protected': mk.protectedRegion });
    }
    var out = {
      'id': TOKEN.test(lines(comp.comment)[0]) ? lines(comp.comment)[0] : 'ae:item' + comp.id,
      'name': comp.name,
      'settings': {
        'width': comp.width, 'height': comp.height, 'fps': comp.frameRate, 'duration': comp.duration, 'bgColor': comp.bgColor,
        'workArea': [comp.workAreaStart, comp.workAreaStart + comp.workAreaDuration], 'hideShyLayers': comp.hideShyLayers
      },
      'markers': markers,
      'layers': []
    };
    for (n = 1; n <= comp.numLayers; n++) {
      out.layers.push(exportLayer(comp.layer(n), tokens));
    }
    comps.push(out);
  }
  var doc = {
    'aebExport': 1,
    'app': { 'version': app.version, 'os': $.os, 'engine': $.version },
    'buildId': buildId,
    'scope': cfg.full ? 'full' : 'delta',
    'channel': 'folders',
    'comps': comps
  };
  TEV.save([{ 'name': 'export', 'json': TJSON.stringify(doc) }], evidence, 'export');
})();
