// 92-extra: the generic matchName trees of LayerBase.extra (section 3.2), for what the typed model does not cover.
//
// Each tree is a PropertyGroup whose mn is a top-level group of the layer (ADBE Effect Parade, ADBE Root Vectors
// Group, ...). The walk keeps an explicit stack (no recursion, section 6.2). A child group of an indexed group is
// added with addProperty in tree order, which is AE's insertion order (lint IR_GROUP_ORDER keeps it so); a child
// of a named group is found by matchName and added only when AE does not list it. Leaves carry AE-native values
// (the exporter's units) with key times in composition frames; Dashes children go through addProperty first
// (measured p12). LayerIndex, MaskIndex, Custom, NoValue and TextDocument leaves are not written (their values
// name tokens or need the typed model) and are logged. Every leaf is optional: a refused value is a warning and
// the layer continues.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.EXTRA_SKIP_TYPES = { LayerIndex: true, MaskIndex: true, Custom: true, NoValue: true, TextDocument: true };

AEB.isIndexedGroup = function (g) {
  try {
    return g.propertyType === AEB.enumValue('PropertyType', 'INDEXED_GROUP');
  } catch (e) {
    return false;
  }
};

// The Animated form of a RawProperty.
AEB.rawAnimated = function (p) {
  var a;
  if (AEB.isArray(p.keys) && p.keys.length) {
    a = { keys: p.keys };
  } else {
    a = { k: p.value };
  }
  if (typeof p.expression === 'string') {
    a.expression = p.expression;
  }
  return a;
};

AEB.buildExtra = function (ctx, layer, L, info) {
  var stack = [], i, g, top, fr, child, path, grp, added, idx, mn, getProp;
  for (i = L.extra.length - 1; i >= 0; i--) {
    g = L.extra[i];
    if (!g || !g.mn) {
      continue;
    }
    try {
      top = layer.property(String(g.mn));
    } catch (e0) {
      top = null;
    }
    if (!top) {
      AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', L, 'extra tree ' + g.mn + ': the layer has no such group');
      continue;
    }
    stack.push({ group: g, path: [String(g.mn)], i: 0 });
  }
  while (stack.length) {
    fr = stack[stack.length - 1];
    if (!fr.group.children || fr.i >= fr.group.children.length) {
      stack.pop();
      continue;
    }
    if (stack.length > ctx.limits.maxDepth) {
      throw AEB.error('DEPTH_LIMIT', 'extra tree nested deeper than runtime.maxDepth ' + ctx.limits.maxDepth);
    }
    child = fr.group.children[fr.i];
    fr.i++;
    if (!child || !child.mn) {
      continue;
    }
    mn = String(child.mn);
    ctx.step = 'extra ' + fr.path.join('/') + '/' + mn;
    try {
      grp = AEB.resolve(layer, fr.path);
      if (AEB.isArray(child.children)) {
        if (AEB.isIndexedGroup(grp)) {
          added = grp.addProperty(mn);
          idx = added.propertyIndex;
          if (child.name) {
            added.name = String(child.name);
          }
          path = fr.path.concat([idx]);
        } else {
          if (!grp.property(mn)) {
            grp.addProperty(mn);
          }
          path = fr.path.concat([mn]);
        }
        if (child.enabled === false) {
          AEB.resolve(layer, path).enabled = false;
        }
        stack.push({ group: child, path: path, i: 0 });
        continue;
      }
      if (AEB.has(AEB.EXTRA_SKIP_TYPES, String(child.type))) {
        AEB.log(ctx, 'extra leaf ' + mn + ' (' + child.type + ') on ' + L.name + ' is not written by the runtime');
        continue;
      }
      if (String(grp.matchName) === AEB.DASHES) {
        added = grp.addProperty(mn);
        getProp = AEB.heldGetter(added);
      } else {
        getProp = AEB.locator(layer, fr.path.concat([mn]));
      }
      AEB.writeAnimated(ctx, getProp, AEB.rawAnimated(child), AEB.propInfo(info, fr.path.concat([mn]), { optional: true }));
    } catch (e) {
      AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', L, 'extra ' + fr.path.join('/') + '/' + mn + ': ' + AEB.errText(e));
    }
  }
};
