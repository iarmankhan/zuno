#!/usr/bin/env tsx
const [, , command, ...args] = process.argv;

switch (command) {
  case 'run':
    console.warn(`run "${args.join(' ')}" — not yet implemented (M1 stub)`);
    break;
  case 'follow':
    console.warn(`follow ${args[0] ?? '<id>'} — not yet implemented (M1 stub)`);
    break;
  case 'runs':
    console.warn(`runs ${args[0] ?? 'list'} — not yet implemented (M1 stub)`);
    break;
  default:
    console.warn('usage: zuno run|follow|runs');
    process.exit(command === undefined ? 1 : 0);
}
