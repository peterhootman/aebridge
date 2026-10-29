// 70-footage: footage items, solids, placeholders and the footage layers that use them (sections 6.2 and 10.14).
//
// Files: every Footage with source kind 'file' is imported once, before any comp is built, from the bundle path
// its Asset names (assets/img_<sha16>.<ext>, joined in URI form and contained in the bundle like every other
// path, 30-locate), as footage, then renamed after the Footage, filed into its folder (Footage under the frame
// folder, 10.1), labelled and given its identity comment. The alpha mode is the one the IR names, STRAIGHT by
// default (10.14), set on mainSource when the file has an alpha channel.
// Scale: the footage layer's Scale is the IR's transform.scale, written as given. The importer folds
// 100 * pixelScale / exportScale into it (10.14, decisions row Raster export scale); the runtime never infers a
// scale from the footage's pixel size. It only checks that the imported pixel size equals Footage.source.width
// and height, because a file that differs from what the importer measured would sit at the wrong size
// (FOOTAGE_SIZE_MISMATCH).
// A missing file (or one that fails to import) becomes a placeholder of the same size (ASSET_MISSING, and a
// needs-human marker in every comp that uses it), so the layer, its crop and its transform are still built.
// Footage of kind 'placeholder' is imported as a placeholder on purpose.
// Solids: the first layer that uses a solid Footage creates it with addSolid; later layers add the same item.
// The item is renamed, filed into the Footage's folder (Solids, 10.1) and labelled; the folder AE files new
// solids into is removed again when that leaves it empty and the build created it.
// Crops (10.14): by 'matte' the planner's crop matte layer is set as the track matte in 85-mattes (L.matte, or
// crop.matteLayer when the planner left L.matte out); by 'mask' a mask from crop.maskPath (footage pixel space,
// ADD) is added unless the layer already carries a mask with derivedFrom 'crop'.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.mainCompTiming = function (ctx) {
  var c = ctx.data && ctx.data.comps && ctx.data.comps.length ? ctx.data.comps[0] : null, fps = c ? (Number(c.fps) || 30) : 30;
  return { fps: fps, duration: c ? AEB.compDuration(c) : 5 };
};

// Name, folder, label and identity comment of a project item made for Footage f.
AEB.setupFootageItem = function (ctx, item, f, name) {
  try {
    item.name = String(name !== undefined ? name : f.name);
  } catch (e) {
    AEB.log(ctx, 'could not rename footage ' + f.id + ': ' + AEB.errText(e));
  }
  if (f.folder && ctx.folders[f.folder]) {
    item.parentFolder = ctx.folders[f.folder];
  }
  if (typeof f.label === 'number') {
    item.label = f.label;
  }
  item.comment = AEB.commentWithToken(AEB.tokenOf(f.id, f.comment), f.comment);
};

AEB.placeholderItem = function (ctx, f) {
  var t = AEB.mainCompTiming(ctx), s = f.source || {}, w = Math.max(1, Math.round(Number(s.width) || 100)), h = Math.max(1, Math.round(Number(s.height) || 100));
  return app.project.importPlaceholder(String(f.name), w, h, t.fps, t.duration);
};

// The bundle File of a file Footage's asset, or null with the reason in ctx.footageWhy.
AEB.footageFile = function (ctx, f) {
  var a = ctx.assetById[f.source.asset], file;
  if (!a || !a.path) {
    ctx.footageWhy = 'the BuildDoc has no asset ' + f.source.asset;
    return null;
  }
  try {
    file = AEB.childFile(ctx.bundle, a.path);
  } catch (e) {
    ctx.footageWhy = AEB.errText(e);
    return null;
  }
  if (!file.exists) {
    ctx.footageWhy = a.path + ' is missing from the handoff folder';
    return null;
  }
  return file;
};

AEB.importFootageItem = function (ctx, f) {
  var file = AEB.footageFile(ctx, f), io, asType, item, mode, s = f.source;
  if (!file) {
    return null;
  }
  io = new ImportOptions(file);
  asType = AEB.enumValue('ImportAsType', 'FOOTAGE');
  try {
    if (asType !== undefined && io.canImportAs(asType)) {
      io.importAs = asType;
    }
  } catch (e) {
    // the default import type is footage for a still image
  }
  try {
    item = app.project.importFile(io);
  } catch (e2) {
    ctx.footageWhy = 'importFile threw: ' + AEB.errText(e2);
    return null;
  }
  if (!item) {
    ctx.footageWhy = 'importFile returned nothing';
    return null;
  }
  mode = AEB.enumValue('AlphaMode', s.alpha || 'STRAIGHT');
  try {
    if (mode !== undefined && item.mainSource && item.mainSource.hasAlpha !== false) {
      item.mainSource.alphaMode = mode;
    }
  } catch (e3) {
    AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', null, 'footage ' + f.name + ': alphaMode ' + (s.alpha || 'STRAIGHT') + ': ' + AEB.errText(e3));
  }
  if (typeof s.width === 'number' && typeof s.height === 'number' &&
      (Math.round(s.width) !== Math.round(Number(item.width)) || Math.round(s.height) !== Math.round(Number(item.height)))) {
    AEB.warn(ctx, 'evidence', 'FOOTAGE_SIZE_MISMATCH', null, 'footage ' + f.name + ' imported at ' + item.width + 'x' + item.height +
      ' px; the IR measured ' + s.width + 'x' + s.height + ' px, so layers scaled from it sit at the wrong size');
  }
  return item;
};

// Imports every file and placeholder Footage (solids are created by their first layer). Never fatal: a Footage
// that cannot be imported becomes a placeholder, and one that cannot even be that is reported and left out.
AEB.buildFootage = function (ctx) {
  var list = ctx.data.footage || [], i, f, item;
  for (i = 0; i < list.length; i++) {
    f = list[i];
    if (!f || !f.source || f.source.kind === 'solid') {
      continue;
    }
    ctx.step = 'footage ' + f.id;
    item = null;
    ctx.footageWhy = '';
    try {
      if (f.source.kind === 'file') {
        item = AEB.importFootageItem(ctx, f);
        if (!item) {
          ctx.footageMissing[f.id] = ctx.footageWhy;
          AEB.warn(ctx, 'evidence', 'ASSET_MISSING', null, 'footage ' + f.name + ': ' + ctx.footageWhy + '; a placeholder of the same size stands in');
        }
      }
      if (!item) {
        item = AEB.placeholderItem(ctx, f);
      }
      ctx.created.push(item);
      AEB.setupFootageItem(ctx, item, f);
      ctx.footageItems[f.id] = item;
    } catch (e) {
      AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', null, 'footage ' + f.name + ' (' + f.id + '): ' + AEB.errText(e));
    }
  }
};

// A footage layer: the imported item added at the comp's duration (the duration applies to stills).
AEB.footageLayer = function (ctx, comp, cIR, L) {
  var item = ctx.footageItems[L.footage], f = ctx.footageById[L.footage], layer;
  if (!item && f && f.source && f.source.kind === 'solid') {
    return AEB.solidLayer(ctx, comp, cIR, L);
  }
  if (!item) {
    throw AEB.error('FOOTAGE_MISSING', 'layer ' + L.id + ' uses footage ' + L.footage + ', which was not imported');
  }
  layer = comp.layers.add(item, AEB.compDuration(cIR));
  if (AEB.has(ctx.footageMissing, L.footage)) {
    AEB.noteMarker(ctx, comp, Number(cIR.fps) || 30, 'needs-human: replace the placeholder under ' + L.name + ' with ' +
      (f ? f.name : L.footage) + ' (' + ctx.footageMissing[L.footage] + ')');
  }
  return layer;
};

// Removes the folder AE filed a new solid into when the move left it empty and the build did not get it from the
// open project (never in anyProject mode, where an empty folder may be the animator's).
AEB.tidySolidsFolder = function (ctx, folder) {
  var k;
  if (!folder || (ctx.manifest.options && ctx.manifest.options.anyProject === true)) {
    return;
  }
  try {
    if (folder.id === app.project.rootFolder.id || folder.numItems !== 0) {
      return;
    }
    for (k in ctx.folders) {
      if (AEB.has(ctx.folders, k) && ctx.folders[k] && ctx.folders[k].id === folder.id) {
        return;
      }
    }
    folder.remove();
  } catch (e) {
    // the folder stays; it is harmless
  }
};

// Solid and adjustment layers. The source item is made by the first layer of a Footage and shared afterwards.
AEB.solidLayer = function (ctx, comp, cIR, L) {
  var f = ctx.footageById[L.footage], item = ctx.footageItems[L.footage], dur = AEB.compDuration(cIR), color = [1, 1, 1];
  var w = comp.width, h = comp.height, layer, src, old = null;
  if (item) {
    layer = comp.layers.add(item, dur);
  } else {
    if (f && f.source && f.source.kind === 'solid') {
      color = AEB.rgb3(f.source.color);
      w = Math.max(1, Math.round(f.source.width));
      h = Math.max(1, Math.round(f.source.height));
    } else if (f && f.source) {
      w = Math.max(1, Math.round(f.source.width || comp.width));
      h = Math.max(1, Math.round(f.source.height || comp.height));
    }
    layer = comp.layers.addSolid(color, String(f && f.name ? f.name : L.name), w, h, 1, dur);
    if (f) {
      try {
        src = layer.source;
        old = src.parentFolder;
        AEB.setupFootageItem(ctx, src, f);
        ctx.footageItems[L.footage] = src;
        ctx.created.push(src);
        if (f.folder && ctx.folders[f.folder]) {
          AEB.tidySolidsFolder(ctx, old);
        }
      } catch (e) {
        AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', L, 'solid source ' + L.footage + ': ' + AEB.errText(e));
      }
    }
  }
  if (L.kind === 'adjustment') {
    layer.adjustmentLayer = true;
  }
  return layer;
};

// The mask construction of a crop (10.14); the matte construction is a track matte (85-mattes).
AEB.footageCrop = function (ctx, layer, L, info) {
  var c = L.crop, i;
  if (!c || c.by !== 'mask' || !c.maskPath) {
    return;
  }
  for (i = 0; L.masks && i < L.masks.length; i++) {
    if (L.masks[i] && L.masks[i].derivedFrom === 'crop') {
      return;
    }
  }
  AEB.buildMasks(ctx, layer, {
    id: L.id, name: L.name, ae: L.ae,
    masks: [{ id: L.id + ':crop', name: 'crop', mode: 'ADD', inverted: false, path: { k: c.maskPath }, derivedFrom: 'crop' }]
  }, info);
};
