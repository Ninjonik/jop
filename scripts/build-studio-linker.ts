import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const sourceDirectory = resolve('roblox/studio-linker');
const output = join(sourceDirectory, 'dist/JopLinker.rbxmx');
const cdata = (source: string) => source.replaceAll(']]>', ']]]]><![CDATA[>');
const property = (name: string, value: string) => `<string name="${name}">${value}</string>`;
async function item(name: string, file: string, children = '') {
  const source = await readFile(join(sourceDirectory, file), 'utf8');
  return `<Item class="${name === 'JopLinker' ? 'Script' : 'ModuleScript'}" referent="${name}"><Properties>${property('Name', name)}<ProtectedString name="Source"><![CDATA[${cdata(source)}]]></ProtectedString></Properties>${children}</Item>`;
}
async function main() {
  const modules = await Promise.all(
    ['Design', 'LinkModel', 'Checker'].map((name) => item(name, `${name}.lua`)),
  );
  const root = await item('JopLinker', 'Main.plugin.lua', modules.join(''));
  await mkdir(dirname(output), { recursive: true });
  await writeFile(
    output,
    `<roblox version="4"><External>null</External><External>nil</External>${root}</roblox>`,
  );
  console.log(`Built ${output}`);
  if (process.argv.includes('--install')) {
    const pluginsDirectory = join(homedir(), 'Documents/Roblox/Plugins');
    await mkdir(pluginsDirectory, { recursive: true });
    const destination = join(pluginsDirectory, 'JopLinker.rbxmx');
    await copyFile(output, destination);
    console.log(`Installed ${destination}. Reload Studio to load the local plugin.`);
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
