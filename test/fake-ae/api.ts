// The base of every object a script can touch. The host exposes an ApiObject to the script through a proxy
// (host.ts) that only shows the AE member names: accessors and methods on the class prototypes whose names do
// not start with '_'. State lives in '_'-prefixed fields, internal helpers in '_'-prefixed methods, so neither
// leaks into the script. The proxy checks _valid() before every member access (ReferenceError "Object is
// invalid", measured p02), logs mutating calls, and converts arguments and results across the realm boundary.
import type { FakeAe } from './host.ts';

export abstract class ApiObject {
  readonly _host: FakeAe;
  constructor(host: FakeAe) {
    this._host = host;
  }
  /** False once the object is deleted or (for property handles) invalidated by a sibling insertion. */
  _valid(): boolean {
    return true;
  }
  /** Stable path for the call log ('layer#3/ADBE Transform Group/ADBE Opacity'). */
  abstract _path(): string;
  /** Attribute-style lookup (`comp.layers[1]`, `layer.transform`, `group.position`); undefined when unknown. */
  _attr(_name: string): unknown {
    return undefined;
  }
  /** Names `for (k in obj)` enumerates; value objects (Shape, KeyframeEase, MarkerValue) list theirs. */
  _attrNames(): string[] {
    return [];
  }
  /** The AE class name ('ShapeLayer', 'Property'), for toString and the unmodeled list. */
  abstract _className(): string;
  /** False for members the running AE version does not have (version gates, section 6.2 10-caps). */
  _hasMember(_name: string): boolean {
    return true;
  }
  /** Stores an attribute that has no setter (ScriptUI property bags); false when the object takes none. */
  _setAttr(_name: string, _value: unknown): boolean {
    return false;
  }
  toString(): string {
    return `[object ${this._className()}]`;
  }
}

/**
 * Members that only read. Every other method call and every setter is a mutation and goes into the call log;
 * reads are logged only with FakeAeOptions.logReads. Throws are always logged.
 */
export const READ_MEMBERS: ReadonlySet<string> = new Set([
  'toString', 'property', 'item', 'layer', 'byName', 'propertyGroup', 'canAddProperty', 'keyTime', 'keyValue',
  'keyInInterpolationType', 'keyOutInterpolationType', 'keyInTemporalEase', 'keyOutTemporalEase',
  'keyInSpatialTangent', 'keyOutSpatialTangent', 'keyTemporalContinuous', 'keyTemporalAutoBezier',
  'keySpatialContinuous', 'keySpatialAutoBezier', 'keyRoving', 'keySelected', 'keyLabel', 'nearestKeyIndex',
  'valueAtTime', 'isInterpolationTypeValid', 'getSeparationFollower', 'getParameters', 'sourceRectAtTime',
  'sourcePointToComp', 'compPointToSource', 'activeAtTime', 'hasGlyphsFor', 'getFontsByPostScriptName',
  'getFontsByFamilyNameAndStyleName', 'findMenuCommandId', 'havePref', 'getPrefAsLong', 'getPrefAsString',
  'getPrefAsFloat', 'getPrefAsBool', 'read', 'readln', 'readch', 'tell', 'getFiles', 'getRelativeURI', 'resolve',
  'characterRange', 'paragraphRange', 'composedLineRange', 'outputModule', 'canImportAs', 'isEncodingAvailable',
  'decode', 'encode', 'getSettings', 'templates', 'layerID',
]);
