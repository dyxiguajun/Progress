import { expect, it } from 'vitest';
import { demoWorkspace } from '../src/core/components';
import { importFile, packageComponent, packageWorkspace } from '../src/core/packages';

it('exports the workspace validated at click time even when the ZIP module loads later', async () => {
  const workspace = structuredClone(demoWorkspace());
  const original = workspace.name;
  const pending = packageWorkspace(workspace);
  workspace.name = 'later edit';
  const data = new Uint8Array(await pending).buffer;
  const restored = await importFile('snapshot.progresspack', data);
  expect(restored.workspace?.name).toBe(original);
});

it('keeps manifest, schema and data from the same validated component revision', async () => {
  const component = structuredClone(demoWorkspace().components.at(-1)!);
  const original = structuredClone(component);
  const pending = packageComponent(component);
  component.manifest.name = 'later edit';
  component.configSchema.title = 'later schema';
  component.metrics![0].name = 'later metric';
  const data = new Uint8Array(await pending).buffer;
  const restored = await importFile('snapshot.progressmod', data);
  expect(restored.component?.manifest).toEqual(original.manifest);
  expect(restored.component?.configSchema).toEqual(original.configSchema);
  expect(restored.component?.metrics).toEqual(original.metrics);
});
