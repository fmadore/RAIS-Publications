// The scripts are plain browser scripts that share window.RV; the ones
// without DOM code run in Node with an empty window.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export function load(...names) {
    const window = {};
    const context = vm.createContext({ window, console, URLSearchParams });
    for (const name of names) {
        const file = new URL(`../../web/assets/js/${name}`, import.meta.url);
        vm.runInContext(readFileSync(file, 'utf8'), context, { filename: name });
    }
    return window.RV;
}
/** Values from the other context, as plain ones deepEqual accepts. */
export const plain = (value) => JSON.parse(JSON.stringify(value));
