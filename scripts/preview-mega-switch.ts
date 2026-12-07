import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import sharp from 'sharp';
import { stateGroups, tiles } from '../src/app/data/tiles';
import { resolveComponentStyles } from '../src/lib/station/tile-state';

const rows = [
  ['Default', 'singleMegaSwitch', 'default', 'normal'],
  ['Straight reserved', 'singleMegaSwitch', 'blTbr', 'reserved'],
  ['Straight occupied', 'singleMegaSwitch', 'blTbr', 'occupied'],
  ['Diagonal reserved', 'singleMegaSwitch', 'blTtr', 'reserved'],
  ['Diagonal occupied', 'singleMegaSwitch', 'blTtr', 'occupied'],
  ['Without OCP', 'singleMegaSwitchNoOcp', 'default', 'normal'],
];
const orientations = [
  ['Normal', 0, false],
  ['Mirrored', 0, true],
  ['Rotated', 180, false],
  ['Rotated + mirrored', 180, true],
] as const;
const content: string[] = [];
orientations.forEach(([name], col) =>
  content.push(`<text x="${col * 230 + 12}" y="22" fill="#eee" font-size="13">${name}</text>`),
);
rows.forEach(([label, type, state, variant], row) => {
  orientations.forEach(([, rotation, mirrored], col) => {
    const tile = tiles[type];
    const styles = resolveComponentStyles(tile, { occupation: { state, variant } }, stateGroups);
    const svg = renderToStaticMarkup(
      createElement(tile.component, { bottomswitchtext: '101' } as never),
    ).replace(/var\((--[^,()]+),\s*([^()]*)\)/g, (_, key, fallback) => styles[key] ?? fallback);
    const transform = `translate(112.5 150) rotate(${rotation}) scale(${mirrored ? -1 : 1} 1) translate(-112.5 -150)`;
    const inner = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
    content.push(
      `<g transform="translate(${col * 230 + 12} ${row * 290 + 35})"><text y="15" fill="#bbb" font-size="12">${label}</text><g transform="translate(0 25) scale(.8)"><g transform="${transform}">${inner}</g></g></g>`,
    );
  });
});
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="920" height="1775"><rect width="100%" height="100%" fill="#25282e"/>${content.join('')}</svg>`;
const output = process.argv[2] ?? 'mega-switch-preview.png';
async function writePreview() {
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output.replace(/\.png$/, '.svg'), svg);
  await sharp(Buffer.from(svg)).png().toFile(output);
  console.log(`Rendered mega-switch states and orientations: ${output}`);
}
writePreview().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
