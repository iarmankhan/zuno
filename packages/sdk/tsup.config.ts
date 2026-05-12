import { defineZunoTsup } from '@zuno/build-config/tsup';

export default defineZunoTsup({
  entry: [
    'src/index.ts',
    'src/agent-loop.ts',
    'src/storage.ts',
    'src/sandbox.ts',
    'src/skills.ts',
    'src/memory.ts',
    'src/stream.ts',
  ],
});
