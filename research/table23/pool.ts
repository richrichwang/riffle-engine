// Keep the TypeScript range parser and the C++ trainer in separate processes.
import { readFileSync } from 'node:fs';
import { tableInput } from './index.js';

process.stdout.write(tableInput(JSON.parse(readFileSync(0, 'utf8'))));
