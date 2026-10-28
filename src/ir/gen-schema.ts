// Generates src/ir/schema.json (JSON Schema 2020-12) from src/ir/types.ts with ts-json-schema-generator, and the four
// contract schemas section 4 and 13 Phase 0 name, from the same types: src/ir/export.schema.json (ExportDoc),
// src/ir/run.schema.json (RunJson), src/figma/scene.schema.json (FigmaScene) and src/figma/dump.schema.json (AebDump).
//
//   node --experimental-strip-types src/ir/gen-schema.ts
//
// The committed files must equal what this produces; src/ir/schema.test.ts asserts it. The generator emits draft-07, so
// the output is rewritten for 2020-12 here: `definitions` becomes `$defs` (refs included), discriminator wrappers drop their
// redundant `required`, and the BlendMode definition receives its enum from enums.json `blendingMode` (the type is a plain
// string in types.ts so every stage may pass AE names through).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { createGenerator } from 'ts-json-schema-generator';

const here = dirname(fileURLToPath(import.meta.url));
export const TYPES_PATH = join(here, 'types.ts');
export const SCHEMA_PATH = join(here, 'schema.json');
export const ENUMS_PATH = join(here, 'enums.json');

/** The contract schemas beside schema.json: type name, committed path, $id. */
export const CONTRACT_SCHEMAS: { type: string; path: string; id: string; description: string }[] = [
  { type: 'ExportDoc', path: join(here, 'export.schema.json'), id: 'https://aebridge.dev/schema/export.json', description: 'What aeb-export.jsx writes (docs/ARCHITECTURE.md section 3.2).' },
  { type: 'RunJson', path: join(here, 'run.schema.json'), id: 'https://aebridge.dev/schema/run.json', description: 'run.json, written by the runtime (section 6.8).' },
  { type: 'FigmaScene', path: join(here, '..', 'figma', 'scene.schema.json'), id: 'https://aebridge.dev/schema/figma-scene.json', description: 'The one input of importFigma (section 9.2).' },
  { type: 'AebDump', path: join(here, '..', 'figma', 'dump.schema.json'), id: 'https://aebridge.dev/schema/aeb-dump.json', description: 'One reply of the MCP extractor (section 9.2).' },
];

type JsonObject = Record<string, unknown>;

function rewriteRefs(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(rewriteRefs);
  if (node && typeof node === 'object') {
    const out: JsonObject = {};
    const record = node as JsonObject;
    for (const [key, value] of Object.entries(record)) {
      if (key === '$ref' && typeof value === 'string' && value.startsWith('#/definitions/')) {
        out[key] = '#/$defs/' + value.slice('#/definitions/'.length);
      } else if (key === 'required' && isRecord(record.discriminator) && Array.isArray(record.oneOf)) {
        // The generator repeats `required: [tag]` on the discriminator wrapper; every branch already requires the tag and ajv's
        // strict mode refuses a required property the wrapper does not declare.
        continue;
      } else {
        out[key] = rewriteRefs(value);
      }
    }
    return out;
  }
  return node;
}

function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function generateSchema(): JsonObject {
  const generator = createGenerator({
    path: TYPES_PATH,
    type: 'AeirProject',
    expose: 'all',
    topRef: true,
    jsDoc: 'basic', // only JSON Schema tags such as @discriminator; comments stay out of the schema
    skipTypeCheck: true,
    strictTuples: true,
    additionalProperties: false,
    sortProps: true,
    discriminatorType: 'open-api', // unions tagged @discriminator kind become discriminator + oneOf, so ajv reports only the matching branch
  });
  const draft7 = generator.createSchema('AeirProject') as JsonObject;
  const defs = rewriteRefs(draft7.definitions) as JsonObject;

  const enums = JSON.parse(readFileSync(ENUMS_PATH, 'utf8')) as { blendingMode: { ae: string }[] };
  const blend = defs.BlendMode as JsonObject | undefined;
  if (!blend || blend.type !== 'string') throw new Error('BlendMode definition missing from the generated schema');
  blend.enum = enums.blendingMode.map((row) => row.ae);

  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'https://aebridge.dev/schema/aeir.json',
    title: 'AeirProject',
    description: 'One .aeir.json document: the aebridge intermediate representation (docs/ARCHITECTURE.md section 3).',
    $ref: (rewriteRefs({ $ref: draft7.$ref }) as JsonObject).$ref,
    $defs: defs,
  };
}

export function schemaText(): string {
  return JSON.stringify(generateSchema(), null, 2) + '\n';
}

/** One contract schema (2020-12, closed objects, the same generator settings as schema.json). */
export function generateContractSchema(type: string, id: string, description: string): JsonObject {
  const generator = createGenerator({
    path: TYPES_PATH,
    type,
    expose: 'all',
    topRef: true,
    jsDoc: 'basic',
    skipTypeCheck: true,
    strictTuples: true,
    additionalProperties: false,
    sortProps: true,
    discriminatorType: 'open-api',
  });
  const draft7 = generator.createSchema(type) as JsonObject;
  const defs = rewriteRefs(draft7.definitions) as JsonObject;
  const blend = defs.BlendMode as JsonObject | undefined;
  if (blend && blend.type === 'string') {
    const enums = JSON.parse(readFileSync(ENUMS_PATH, 'utf8')) as { blendingMode: { ae: string }[] };
    blend.enum = enums.blendingMode.map((row) => row.ae);
  }
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: id,
    title: type,
    description,
    $ref: (rewriteRefs({ $ref: draft7.$ref }) as JsonObject).$ref,
    $defs: defs,
  };
}

export function contractSchemaText(c: (typeof CONTRACT_SCHEMAS)[number]): string {
  return JSON.stringify(generateContractSchema(c.type, c.id, c.description), null, 2) + '\n';
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  writeFileSync(SCHEMA_PATH, schemaText());
  process.stdout.write(`wrote ${SCHEMA_PATH}\n`);
  for (const c of CONTRACT_SCHEMAS) {
    mkdirSync(dirname(c.path), { recursive: true });
    writeFileSync(c.path, contractSchemaText(c));
    process.stdout.write(`wrote ${c.path}\n`);
  }
}
