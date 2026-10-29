// 47-select: the selection discipline of section 6.6 and the menu commands the runtime issues.
//
// Menu commands act on the active item, and the comp is built closed (activeItem stays null after addComp,
// measured p01; closed is 2.6x faster, measured p09), so every executeCommand is verified by readback: when the
// first readback fails the comp is opened in the viewer once and the command is retried (whether a command
// reaches a closed comp is unmeasured, P12). Each command goes to run.json.commands as
// { id, token, verified, retriedInViewer }.
// Deselect All (2004 on 26.5, measured p07) clears selected layers and properties in one call; its readback is
// comp.selectedLayers.length === 0 && comp.selectedProperties.length === 0. When the command cannot be verified,
// or the calibration entry in use has no Deselect All id, the per-item deselect loop runs instead and the run
// records COMMAND_UNVERIFIED. An empty selection needs no command.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.selectionCount = function (comp) {
  var n = { layers: -1, props: -1 };
  try {
    n.layers = comp.selectedLayers.length;
  } catch (e) {
    n.layers = -1;
  }
  try {
    n.props = comp.selectedProperties.length;
  } catch (e2) {
    n.props = -1;
  }
  return n;
};

AEB.selectionEmpty = function (comp) {
  var n = AEB.selectionCount(comp);
  return n.layers === 0 && n.props === 0;
};

// The Deselect All id from the calibration entry in use, or null (the 'default' entry carries none).
AEB.deselectCommand = function (ctx) {
  var c = ctx.cal && ctx.cal.commands ? ctx.cal.commands : null;
  return c && typeof c.deselectAll === 'number' && c.deselectAll > 0 ? c.deselectAll : null;
};

// The layer-style command id for a style name (Drop Shadow 9000 .. Stroke 9008, measured p07), only when the
// calibration entry in use lists the layer-style ids as measured (section 6.6); null otherwise.
AEB.STYLE_ORDER = ['dropShadow', 'innerShadow', 'outerGlow', 'innerGlow', 'bevelEmboss', 'chromeFX', 'solidFill', 'gradientFill', 'frameFX'];

AEB.styleCommand = function (ctx, name) {
  var c = ctx.cal && ctx.cal.commands ? ctx.cal.commands : null, i, id;
  if (!c || !AEB.isArray(c.layerStyles) || !AEB.calMeasured(ctx, 'commands.layerStyles')) {
    return null;
  }
  for (i = 0; i < AEB.STYLE_ORDER.length; i++) {
    if (AEB.STYLE_ORDER[i] === name) {
      id = c.layerStyles[i];
      return typeof id === 'number' && id > 0 ? id : null;
    }
  }
  return null;
};

// Opens comp in the viewer, once per comp: after that it is the active item until another comp is opened.
AEB.openViewer = function (ctx, comp) {
  if (ctx.viewerComp === comp) {
    return false;
  }
  try {
    comp.openInViewer();
    ctx.viewerComp = comp;
    AEB.log(ctx, 'opened ' + comp.name + ' in the viewer so menu commands reach it');
    return true;
  } catch (e) {
    AEB.log(ctx, 'openInViewer failed: ' + AEB.errText(e));
    return false;
  }
};

// One menu command with its readback. prepare() (optional) runs before every attempt, check() is the readback.
// Returns the run.json.commands record.
AEB.runCommand = function (ctx, comp, id, token, prepare, check) {
  var rec = { id: id, verified: false, retriedInViewer: false }, attempt = function () {
    if (prepare) {
      prepare();
    }
    try {
      app.executeCommand(id);
    } catch (e) {
      AEB.log(ctx, 'executeCommand(' + id + ') threw: ' + AEB.errText(e));
    }
    try {
      return check() === true;
    } catch (e2) {
      return false;
    }
  };
  if (token) {
    rec.token = token;
  }
  rec.verified = attempt();
  if (!rec.verified && ctx.viewerComp !== comp && AEB.openViewer(ctx, comp)) {
    rec.retriedInViewer = true;
    rec.verified = attempt();
  }
  ctx.run.commands.push(rec);
  return rec;
};

// The per-item deselect loop (properties first, then layers): the fallback when Deselect All is unverified.
AEB.deselectLoop = function (comp) {
  var list, i;
  try {
    list = comp.selectedProperties;
    for (i = list.length - 1; i >= 0; i--) {
      try {
        list[i].selected = false;
      } catch (e) {
        // a property that refuses; the readback below decides
      }
    }
  } catch (e1) {
    // no property selection to read
  }
  try {
    list = comp.selectedLayers;
    for (i = list.length - 1; i >= 0; i--) {
      try {
        list[i].selected = false;
      } catch (e2) {
        // a layer that refuses; the readback below decides
      }
    }
  } catch (e3) {
    // no layer selection to read
  }
  return AEB.selectionEmpty(comp);
};

// COMMAND_UNVERIFIED once per comp and reason, so a long build does not repeat the line per preset.
AEB.warnOnce = function (ctx, key, type, code, layer, detail) {
  if (!ctx.warnedOnce) {
    ctx.warnedOnce = {};
  }
  if (AEB.has(ctx.warnedOnce, key)) {
    return null;
  }
  ctx.warnedOnce[key] = true;
  return AEB.warn(ctx, type, code, layer, detail);
};

// Clears every layer and property selection of comp. Returns true when the readback shows nothing selected.
AEB.deselectAll = function (ctx, comp, token) {
  var id, rec;
  if (AEB.selectionEmpty(comp)) {
    return true;
  }
  id = AEB.deselectCommand(ctx);
  if (id !== null) {
    rec = AEB.runCommand(ctx, comp, id, token, null, function () {
      return AEB.selectionEmpty(comp);
    });
    if (rec.verified) {
      return true;
    }
    AEB.warnOnce(ctx, 'deselect-unverified:' + comp.name, 'command', 'COMMAND_UNVERIFIED', null,
      'Deselect All (' + id + ') did not clear the selection of ' + comp.name + ', even with the comp in the viewer; the deselect loop was used');
  } else {
    AEB.warnOnce(ctx, 'deselect-uncalibrated', 'command', 'COMMAND_UNVERIFIED', null,
      'the calibration entry ' + ctx.calKey + ' has no measured Deselect All id; the deselect loop was used');
  }
  return AEB.deselectLoop(comp);
};

// Leaves exactly one selected layer (section 6.6, layer styles). Returns true when the readback agrees.
AEB.selectOnly = function (ctx, comp, layer, token) {
  var sel;
  if (!AEB.deselectAll(ctx, comp, token)) {
    return false;
  }
  try {
    layer.selected = true;
    sel = comp.selectedLayers;
    return sel.length === 1 && AEB.layerIdOf(sel[0]) === AEB.layerIdOf(layer);
  } catch (e) {
    return false;
  }
};
