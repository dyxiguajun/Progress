import { expect, it } from 'vitest';
import { configErrors } from '../src/core/validation';
import type { Component } from '../src/core/model';
import { builtins } from '../src/core/components';

function form(minimum: number, $schema: string): Component {
  return { ...builtins[0], manifest: { ...builtins[0].manifest, runtime: { type: 'static', entry: 'data.json' } }, configSchema: {
    type: 'object', $schema, properties: { n: { type: 'number', minimum } },
  } };
}

it.each(['http://json-schema.org/draft-07/schema#', 'https://json-schema.org/draft/2020-12/schema'])(
  'keeps separately parsed and edited schemas independent (%s)', (draft) => {
    const original = form(1, draft);
    expect(configErrors(original, { n: 1 })).toEqual([]);
    const copy = JSON.parse(JSON.stringify(original));
    expect(configErrors(copy, { n: 0 })).toHaveLength(1);
    copy.configSchema.properties.n.minimum = 2;
    expect(configErrors(copy, { n: 1 })).toHaveLength(1);
    for (const n of [NaN, Infinity, -Infinity]) expect(configErrors(original, { n })).not.toEqual([]);
    for (let i = 0; i < 40; i++) expect(configErrors(form(i, draft), { n: i })).toEqual([]);
    expect(configErrors(original, { n: 1 })).toEqual([]);
  },
);

it.each(['http://json-schema.org/draft-07/schema#', 'https://json-schema.org/draft/2020-12/schema'])(
  'does not share mutable enum values with the cached validator (%s)', (draft) => {
    const source = form(0, draft);
    const choices = Array.from({ length: 210 }, (_, i) => i);
    source.configSchema.properties.n.enum = choices;
    const saved = structuredClone(source);
    expect(configErrors(source, { n: 7 })).toEqual([]);
    choices[7] = 999;
    expect(configErrors(source, { n: 7 })).not.toEqual([]);
    expect(configErrors(saved, { n: 7 })).toEqual([]);
    expect(configErrors(saved, { n: 999 })).not.toEqual([]);
  },
);
